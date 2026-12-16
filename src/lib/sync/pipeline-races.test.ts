import assert from "node:assert/strict";
import { beforeEach, describe, test } from "node:test";

import { eq, like } from "drizzle-orm";

import * as schema from "@/db/schema";
import { isForeignKeyError } from "@/lib/sync/apply";
import { BUSY_RETRY_MS, BUSY_TEXT, SKIPPED_TEXT, TURNED_OFF_TEXT } from "@/lib/sync/pipeline";
import { START } from "@/lib/sync/run/run-test-support";
import { STUCK_RUN_TEXT, startRun, UNFINISHED_SOURCE_TEXT } from "@/lib/sync/run/runs";
import { withWrite } from "@/lib/write/audit-write";
import { BLACK_TEAM_URL, CLUBS, ORANGE_TEAM_URL, PEOPLE } from "../../../test/sync-database";
import type { PageGame } from "../../../test/sync-pages";
import { auditRows, createSyncWorld, gameRows, proposalRows, runOnce, runRows, setProtocol, setTeamPage, type SyncWorld } from "../../../test/sync-run";
import { TEST_ADMIN_ID } from "../../../test/db";

// The pipeline against a second session on the same database file: a manual edit between the decision and the write,
// another process holding the write lock, a second run while one is going, and a run that lost its right to write.

const shared: PageGame = { id: "9002", date: "2026-06-06", time: "11:00", home: CLUBS.black, away: CLUBS.orange, protocol: "/speles/game-9002/" };
const orangeOnly: PageGame = { id: "9003", date: "2026-06-07", time: "12:00", home: CLUBS.otherOpponent, away: CLUBS.orange, protocol: "/speles/game-9003/" };
const roster = (person: { name: string; lffId: string; birthdate: string }) => ({ personId: person.lffId, name: person.name, birthDate: person.birthdate });
const HOUR = 60 * 60 * 1000;
const noReset = () => {};

let world: SyncWorld;
let derbyId: number;

function pages(sharedGame: PageGame) {
  setTeamPage(world, BLACK_TEAM_URL, CLUBS.black, [sharedGame], [roster(PEOPLE.striker), roster(PEOPLE.midfielder)]);
  setTeamPage(world, ORANGE_TEAM_URL, CLUBS.orange, [sharedGame, orangeOnly], [roster(PEOPLE.orangePlayer)]);
  setProtocol(world, sharedGame, [], []);
  setProtocol(world, orangeOnly, [], []);
}

/** The admin edits the shared game from a second session (another client on the same file). */
const adminEdits = (values: Partial<typeof schema.games.$inferInsert>) => () =>
  withWrite({ actor: "admin", userId: TEST_ADMIN_ID, afterCommit: noReset }, async (writer) => {
    await writer.update(schema.games, { id: derbyId }, values);
  }, world.other);

const derby = async () => (await world.main.select().from(schema.games).where(eq(schema.games.id, derbyId)))[0];
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

beforeEach(async () => {
  world = await createSyncWorld();
  world.harness.clock = START;
  pages(shared);
  await runOnce(world);
  derbyId = (await gameRows(world.main)).find((game) => game.date === shared.date)!.id;
  world.harness.clock += HOUR;
  world.harness.points.length = 0;
  // A question of Black's list that this run will not see again: the sweep closes it when Black's list is read whole.
  await world.main.insert(schema.syncProposals).values({
    sourceId: world.sync.sources.black, kind: "unknown_venue", subjectKey: "venue:lff|Vecais laukums", message: "Kur tas ir?",
    status: "open", lastSeenAt: START, createdAt: START,
  });
});

describe("a manual edit between the decision and the write", () => {
  test("the game is decided again on fresh data: the manual value stays in the database and the journal, the source's is a proposal", async () => {
    pages({ ...shared, time: "12:00" });
    world.harness.hooks[`write:game:${derbyId}`] = adminEdits({ startTime: "13:00" });
    await runOnce(world);

    assert.equal((await derby()).startTime, "13:00");
    const lastUpdate = (await auditRows(world.main)).filter((row) => row.tableName === "games" && row.recordKey === String(derbyId)).at(-1)!;
    assert.equal(lastUpdate.actor, "admin");
    const open = (await proposalRows(world.main)).filter((row) => row.status === "open");
    assert.deepEqual(open.map((row) => [row.kind, row.subjectKey, row.afterJson]), [["manual_differs", `game:${derbyId}|startTime`, "\"12:00\""]]);
    assert.ok(world.harness.points.includes(`write:game:${derbyId}|again`), "decided once more");
    assert.equal((await proposalRows(world.main)).find((row) => row.subjectKey === "venue:lff|Vecais laukums")?.status, "outdated", "the sweep ran");
    assert.deepEqual((await runRows(world.main)).slice(-2).map((row) => row.status), ["success", "success"]);
  });

  test("a second change while deciding again: the game is skipped, its connections are partial, their list is not swept", async () => {
    pages({ ...shared, time: "12:00" });
    world.harness.hooks[`write:game:${derbyId}`] = adminEdits({ startTime: "13:00" });
    world.harness.hooks[`write:game:${derbyId}|again`] = adminEdits({ round: "Fināls" });
    await runOnce(world);

    const game = await derby();
    assert.deepEqual([game.startTime, game.round], ["13:00", "Fināls"]);
    const rows = (await runRows(world.main)).slice(-2);
    assert.deepEqual(rows.map((row) => [row.status, row.errorText]), [["partial", SKIPPED_TEXT], ["partial", SKIPPED_TEXT]]);
    assert.equal((await proposalRows(world.main)).find((row) => row.subjectKey === "venue:lff|Vecais laukums")?.status, "open", "not closed by the sweep");
  });
});

/** Opens a write transaction on the second client and keeps it until `release`. */
function holdWriteLock() {
  let release!: () => void;
  const gate = new Promise<void>((resolve) => (release = resolve));
  const holder = withWrite({ actor: "admin", userId: TEST_ADMIN_ID, afterCommit: noReset }, async (writer) => {
    await writer.insert(schema.venues, { name: `Aizņemts laukums ${Math.random()}`, createdAt: START });
    await gate;
  }, world.other);
  return { holder, release };
}

/** Runs `act` once, right after the first checkpoint that `matches`. */
function atPoint(matches: (point: string) => boolean, act: () => Promise<void> | void) {
  const deps = world.harness.deps;
  const checkpoint = deps.checkpoint;
  let done = false;
  deps.checkpoint = async (point) => {
    await checkpoint(point);
    if (done || !matches(point)) return;
    done = true;
    await act();
  };
}

/** Holds the write lock from the checkpoint `from` until the next checkpoint that `until` accepts (the steps between meet SQLITE_BUSY twice). */
function busyBetween(from: (point: string) => boolean, until: (point: string) => boolean) {
  let lock: ReturnType<typeof holdWriteLock> | undefined;
  atPoint(from, async () => {
    lock = holdWriteLock();
    await sleep(30);
  });
  atPoint((point) => lock !== undefined && until(point), async () => {
    lock!.release();
    await lock!.holder;
  });
}

const lastRun = async () => {
  const rows = await runRows(world.main);
  const whole = rows.findLast((row) => row.sourceId === null)!;
  return { whole, black: rows.findLast((row) => row.sourceId === world.sync.sources.black), orange: rows.findLast((row) => row.sourceId === world.sync.sources.orange) };
};
const questionStatus = async (subjectKey: string) => (await proposalRows(world.main)).find((row) => row.subjectKey === subjectKey)?.status;

describe("another process holds the write lock", () => {
  test("one retry after a short wait: the write goes through", async () => {
    pages({ ...shared, time: "12:00" });
    let refusedAt = 0;
    let nextPointAt = 0;
    world.harness.hooks[`write:game:${derbyId}`] = async () => {
      const { release } = holdWriteLock();
      await sleep(30);
      refusedAt = Date.now();
      // Released well before the retry: a retry without the wait would meet the lock again and fail.
      setTimeout(release, BUSY_RETRY_MS / 2);
    };
    atPoint((point) => point !== `write:game:${derbyId}` && refusedAt > 0, () => {
      nextPointAt = Date.now();
    });
    await runOnce(world);
    assert.equal((await derby()).startTime, "12:00");
    assert.ok(nextPointAt - refusedAt >= BUSY_RETRY_MS, `the second attempt came ${nextPointAt - refusedAt} ms after the first`);
    assert.equal((await world.main.select().from(schema.venues).where(like(schema.venues.name, "Aizņemts laukums%"))).length, 1, "the holder committed");
    assert.deepEqual((await runRows(world.main)).slice(-2).map((row) => row.status), ["success", "success"]);
  });

  test("busy on the retry too: the game's connections end as errors, the run goes on and closes", async () => {
    pages({ ...shared, time: "12:00" });
    let lock: ReturnType<typeof holdWriteLock> | undefined;
    world.harness.hooks[`write:game:${derbyId}`] = async () => {
      lock = holdWriteLock();
      await sleep(30);
    };
    const orangeGameId = (await gameRows(world.main)).find((game) => game.date === orangeOnly.date)!.id;
    world.harness.hooks[`write:game:${orangeGameId}`] = async () => {
      lock!.release();
      await lock!.holder;
    };
    await runOnce(world);
    assert.equal((await derby()).startTime, "11:00");
    const rows = await runRows(world.main);
    assert.deepEqual(rows.slice(-2).map((row) => [row.status, row.errorText]), [["error", BUSY_TEXT], ["error", BUSY_TEXT]]);
    assert.equal(rows.at(-3)!.status, "error", "the whole run: every connection failed");
    assert.notEqual(rows.at(-3)!.finishedAt, null);
  });
});

describe("the lock and the right to write", () => {
  test("a run while another one is going is refused", async () => {
    const first = await startRun(world.harness.deps, null);
    assert.ok(!("refused" in first));
    assert.deepEqual(await runOnce(world), { refused: "running", since: first.startedAt });
  });

  test("a run that lost its right to write in the middle writes nothing more; the next run closes it", async () => {
    pages({ ...shared, time: "12:00" });
    const deps = world.harness.deps;
    const checkpoint = deps.checkpoint;
    deps.checkpoint = async (point) => {
      if (point.startsWith("write:")) world.harness.clock += HOUR + 1;
      await checkpoint(point);
    };
    const errors: unknown[] = [];
    const log = console.error;
    console.error = (...args: unknown[]) => errors.push(args);
    try {
      await runOnce(world);
    } finally {
      console.error = log;
      deps.checkpoint = checkpoint;
    }
    assert.equal((await derby()).startTime, "11:00", "nothing written");
    assert.equal(errors.length, 1, "the expired run is logged");
    const stuck = (await runRows(world.main)).filter((row) => row.status === "running");
    assert.equal(stuck.length, 3, "the run and both connection rows stay running");

    await runOnce(world);
    const closed = (await runRows(world.main)).filter((row) => stuck.some((old) => old.id === row.id));
    assert.deepEqual(closed.map((row) => [row.status, row.errorText]), stuck.map(() => ["error", STUCK_RUN_TEXT]));
    assert.equal((await derby()).startTime, "12:00", "the next run writes");
  });
});

describe("a write that cannot be done does not stop the run", () => {
  test("the opponent of a new game is deleted before its write: no game, the run ends normally, the next run asks about the name", async () => {
    const newcomer: PageGame = { id: "9004", date: "2026-06-21", time: "10:00", home: CLUBS.black, away: CLUBS.opponent, protocol: null };
    setTeamPage(world, BLACK_TEAM_URL, CLUBS.black, [shared, newcomer], [roster(PEOPLE.striker), roster(PEOPLE.midfielder)]);
    atPoint((point) => point.startsWith("write:") && point.includes("9004"), () =>
      withWrite({ actor: "admin", userId: TEST_ADMIN_ID, afterCommit: noReset }, (writer) => writer.remove(schema.opponents, { id: world.sync.opponents.main }), world.other));
    await runOnce(world);

    assert.deepEqual((await gameRows(world.main)).filter((game) => game.date === newcomer.date), []);
    // Decided again on fresh data the opponent is unknown: the group is only a question, which the next run asks.
    assert.ok(world.harness.points.includes("write:new:lff|9004"));
    const { whole, black } = await lastRun();
    assert.deepEqual([whole.status, whole.errorText, black?.status], ["success", null, "success"]);

    world.harness.clock += HOUR;
    await runOnce(world);
    assert.equal(await questionStatus(`opponent:football|lff|${CLUBS.opponent.name}`), "open");
    assert.deepEqual((await gameRows(world.main)).filter((game) => game.date === newcomer.date), []);
  });

  test("a write that breaks a foreign key is recognised as such (it is re-planned like a changed basis)", async () => {
    const error = await world.main.insert(schema.games).values({
      homeEntryId: world.sync.entries.black, awayOpponentId: world.sync.opponents.main, venueId: 999_999, date: "2026-06-20", startTime: "10:00", createdAt: START,
    }).then(() => null, (failure: unknown) => failure);
    assert.ok(isForeignKeyError(error));
    assert.ok(!isForeignKeyError(new Error("UNIQUE constraint failed: games.id")));
  });

  test("busy twice on the questions not tied to a game: their connection is an error and not swept; the run closes", async () => {
    const strange: PageGame = { id: "9005", date: "2026-06-14", time: "10:00", home: CLUBS.black, away: CLUBS.opponent, venue: "Svešs laukums", protocol: null };
    // The list gives the shared game's number twice with other data: its note stays next to the error.
    setTeamPage(world, BLACK_TEAM_URL, CLUBS.black, [shared, strange, { ...shared, time: "18:00" }], [roster(PEOPLE.striker), roster(PEOPLE.midfielder)]);
    busyBetween((point) => point === "write:identity", (point) => point !== "write:identity");
    await runOnce(world);
    const { whole, black } = await lastRun();
    assert.deepEqual([black?.status, black?.errorText], ["error", `atkārtots numurs ${shared.id}; ${BUSY_TEXT}`]);
    assert.equal(await questionStatus("venue:lff|Vecais laukums"), "open", "Black was not swept");
    assert.equal(await questionStatus("venue:lff|Svešs laukums"), undefined);
    assert.deepEqual([whole.status, whole.finishedAt !== null, whole.emailStatus], ["partial", true, "sent"], "closed, and the letter went out");
  });

  test("busy twice on a logo: the connection is an error, the logo stays, the run closes", async () => {
    await world.main.update(schema.opponents).set({ logoPhotoId: null }).where(eq(schema.opponents.id, world.sync.opponents.other));
    busyBetween((point) => point === `write:logo:${world.sync.opponents.other}`, (point) => point !== `write:logo:${world.sync.opponents.other}`);
    await runOnce(world);
    const [other] = await world.main.select().from(schema.opponents).where(eq(schema.opponents.id, world.sync.opponents.other));
    assert.equal(other.logoPhotoId, null);
    const { whole, orange } = await lastRun();
    assert.deepEqual([orange?.status, orange?.errorText], ["error", BUSY_TEXT]);
    assert.equal(whole.status, "partial");
  });

  test("busy twice on the opponent's page: the game is written, the run is not an error, the next run stores it", async () => {
    const opponentPoint = (point: string) => point.startsWith("write:opponent:");
    const stored = () => world.main.select().from(schema.opponentProtocols);
    await world.main.delete(schema.opponentProtocols);
    busyBetween(opponentPoint, (point) => !opponentPoint(point));
    await runOnce(world);
    const { whole, black, orange } = await lastRun();
    assert.deepEqual([whole.status, black?.status, orange?.status], ["success", "success", "success"]);
    assert.equal(whole.emailStatus, null, "no letter about it");
    assert.deepEqual(await stored(), []);
    world.harness.clock += 60_000;
    await runOnce(world);
    assert.ok((await stored()).length > 0);
  });

  test("a logo written by the sync counts as a change of its connection", async () => {
    await world.main.update(schema.opponents).set({ logoPhotoId: null }).where(eq(schema.opponents.id, world.sync.opponents.other));
    await runOnce(world);
    const { orange } = await lastRun();
    assert.equal(orange?.autoChangedCount, 1);
  });

  test("busy twice on the sweep: that connection is an error, its questions stay open", async () => {
    busyBetween((point) => point === `write:sweep:${world.sync.sources.black}`, (point) => point !== `write:sweep:${world.sync.sources.black}`);
    await runOnce(world);
    const { whole, black, orange } = await lastRun();
    assert.deepEqual([black?.status, black?.errorText, orange?.status], ["error", BUSY_TEXT, "success"]);
    assert.equal(await questionStatus("venue:lff|Vecais laukums"), "open");
    assert.equal(whole.status, "partial");
  });

  test("busy twice on starting a connection's row: it is not read, its row says so at the end", async () => {
    atPoint((point) => point === "locked", () => {
      const { release } = holdWriteLock();
      // Long enough for both tries of Black's row, short enough for Orange's retry to pass.
      setTimeout(release, BUSY_RETRY_MS * 1.5);
    });
    await runOnce(world);
    const { whole, black, orange } = await lastRun();
    assert.deepEqual([black?.status, black?.errorText, orange?.status], ["error", BUSY_TEXT, "success"]);
    assert.ok(black!.id > orange!.id, "written at the end");
    assert.ok(!world.harness.points.includes(`read:${world.sync.sources.black}`), "Black was not read");
    assert.equal(whole.status, "partial");
  });

  test("busy twice on closing a connection's row: the run's closing marks it as unfinished; the run is closed", async () => {
    busyBetween((point) => point === `write:finish:${world.sync.sources.black}`, (point) => point === `write:finish:${world.sync.sources.orange}`);
    await runOnce(world);
    const { whole, black, orange } = await lastRun();
    assert.deepEqual([black?.status, black?.errorText, orange?.status], ["error", UNFINISHED_SOURCE_TEXT, "success"]);
    assert.deepEqual([whole.status, whole.finishedAt !== null], ["partial", true]);
  });

  test("busy once on closing the run: one retry after the wait closes it", async () => {
    atPoint((point) => point === "beforeFinish", async () => {
      const { release } = holdWriteLock();
      await sleep(30);
      setTimeout(release, BUSY_RETRY_MS / 2);
    });
    await runOnce(world);
    const { whole } = await lastRun();
    assert.deepEqual([whole.status, whole.finishedAt !== null], ["success", true]);
  });
});

describe("a connection turned off during the run", () => {
  const orangeQuestion = "venue:lff|Oranžais vecais laukums";

  beforeEach(async () => {
    await world.main.insert(schema.syncProposals).values({
      sourceId: world.sync.sources.orange, kind: "unknown_venue", subjectKey: orangeQuestion, message: "Kur tas ir?",
      status: "open", lastSeenAt: START, createdAt: START,
    });
  });
  const turnOrangeOff = async () => {
    await withWrite({ actor: "admin", userId: TEST_ADMIN_ID, afterCommit: noReset }, (writer) =>
      writer.update(schema.sources, { id: world.sync.sources.orange }, { isEnabled: false }), world.other);
  };

  test("while its games are written: nothing is written for it and none of its questions is closed", async () => {
    pages({ ...shared, time: "12:00" });
    atPoint((point) => point === `write:game:${derbyId}`, turnOrangeOff);
    await runOnce(world);
    const derbyRows = (await auditRows(world.main)).filter((row) => row.tableName === "games" && row.recordKey === String(derbyId));
    assert.equal(derbyRows.at(-1)?.actorSourceId, world.sync.sources.black, "decided again without Orange, written by Black");
    assert.equal(await questionStatus(orangeQuestion), "open");
    const { orange } = await lastRun();
    assert.equal(orange?.status, "partial");
    assert.match(orange?.errorText ?? "", new RegExp(TURNED_OFF_TEXT));
    assert.equal(await questionStatus("venue:lff|Vecais laukums"), "outdated", "Black is swept as usual");
  });

  test("right before its sweep: the sweep is skipped in its own transaction", async () => {
    atPoint((point) => point === `write:sweep:${world.sync.sources.orange}`, turnOrangeOff);
    await runOnce(world);
    assert.equal(await questionStatus(orangeQuestion), "open");
    const { orange } = await lastRun();
    assert.deepEqual([orange?.status, orange?.errorText], ["partial", TURNED_OFF_TEXT]);
  });

  test("«Pārbaudīt tagad» of a connection that is off is refused, and no run starts", async () => {
    await turnOrangeOff();
    const before = (await runRows(world.main)).length;
    assert.deepEqual(await runOnce(world, { kind: "source", sourceId: world.sync.sources.orange }), { refused: "disabled" });
    assert.equal((await runRows(world.main)).length, before);
  });
});
