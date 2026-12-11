import assert from "node:assert/strict";
import { beforeEach, describe, test } from "node:test";

import { eq, sql } from "drizzle-orm";

import * as schema from "@/db/schema";
import { handleSaveCheck, type HandlerEnv } from "@/lib/admin-sync/handlers";
import { isSaving, takeSaveRefusal } from "@/lib/sync/run/live-progress";
import { OUTCOME_TEXTS } from "@/lib/admin-sync/outcome";
import type { createMapFetcher } from "@/lib/sync/fetch";
import { runSync, STALE_PREVIEW_TEXT } from "@/lib/sync/pipeline";
import { loadSourcePreview } from "@/lib/sync/preview/load";
import { START } from "@/lib/sync/run/run-test-support";
import { startSyncRun } from "@/lib/sync/run/start";
import { withWrite } from "@/lib/write/audit-write";
import { BLACK_TEAM_URL, ORANGE_TEAM_URL, PEOPLE } from "../../../../test/sync-database";
import type { PageGame } from "../../../../test/sync-pages";
import {
  CLUBS, createSyncWorld, dumpData, gameRows, proposalRows, runOnce, runRows, setProtocol, setTeamPage, type SyncWorld,
} from "../../../../test/sync-run";
import { TEST_ADMIN_ID } from "../../../../test/db";

// The check of one source on screen («Pārbaudīt tagad») and «Saglabāt» under it, and what a source read only by hand
// means for the runs. Invented pages; the clock is START (2026-06-01, 12:00 in Riga).

const played: PageGame = {
  id: "9001", date: "2026-05-31", time: "10:00", home: CLUBS.black, away: CLUBS.opponent, score: [2, 1], protocol: "/speles/game-9001/",
};
const shared: PageGame = { id: "9002", date: "2026-06-06", time: "11:00", home: CLUBS.black, away: CLUBS.orange, protocol: "/speles/game-9002/" };
const stranger: PageGame = {
  id: "9030", date: "2026-06-21", time: "10:00", home: CLUBS.black, away: { name: "Svešie", clubId: "2999" }, venue: "Svešā halle", protocol: null,
};
const rosterRow = (person: { name: string; lffId: string; birthdate: string }) => ({ personId: person.lffId, name: person.name, birthDate: person.birthdate });

let world: SyncWorld;
let scheduled: (() => Promise<void>)[];
let env: HandlerEnv;

function pages(target: SyncWorld, games: PageGame[] = [played, shared, stranger]) {
  setTeamPage(target, BLACK_TEAM_URL, CLUBS.black, games, [rosterRow(PEOPLE.striker), rosterRow(PEOPLE.midfielder)]);
  setTeamPage(target, ORANGE_TEAM_URL, CLUBS.orange, [shared], [rosterRow(PEOPLE.orangePlayer)]);
  setProtocol(target, played, [{ side: "home", kind: "goal", minute: 5, player: { name: PEOPLE.striker.name, id: PEOPLE.striker.lffId } }]);
  setProtocol(target, shared, [], []);
}

function envOf(target: SyncWorld): HandlerEnv {
  return {
    userId: TEST_ADMIN_ID, db: target.main, now: () => target.harness.clock, afterCommit: () => {}, createDeps: () => target.harness.deps,
    schedule: (callback) => { scheduled.push(callback); },
  };
}

beforeEach(async () => {
  world = await createSyncWorld();
  world.harness.clock = START;
  scheduled = [];
  env = envOf(world);
  pages(world);
});

const check = async (target: SyncWorld = world, sourceId = target.sync.sources.black) => {
  const loaded = await loadSourcePreview(target.harness.deps, sourceId);
  assert.equal(loaded.state, "ok", JSON.stringify(loaded));
  return (loaded as Extract<typeof loaded, { state: "ok" }>).preview;
};
const stateOf = (preview: Awaited<ReturnType<typeof check>>, date: string) => preview.rows.find((row) => row.date === date)!.state;
const setScheduled = (sourceId: number, isScheduled: boolean) =>
  world.main.update(schema.sources).set({ isScheduled }).where(eq(schema.sources.id, sourceId));

/** Checks, saves what was shown and does the work of the run that started. */
async function checkAndSave(target: SyncWorld = world, sourceId = target.sync.sources.black) {
  const preview = await check(target, sourceId);
  const outcome = await handleSaveCheck({ sourceId, fingerprint: preview.fingerprint }, envOf(target));
  await scheduled.pop()?.();
  return { preview, outcome };
}

/** Row counts of every table and the id counters: any write at all shows here. */
async function everything(database: SyncWorld["main"]) {
  const tables = await database.all<{ name: string }>(sql`SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name`);
  const rows: Record<string, unknown> = {};
  for (const { name } of tables) rows[name] = await database.all(sql.raw(`SELECT * FROM "${name}"`));
  return rows;
}

describe("the check", () => {
  test("writes nothing: no table changes, no run, no letter, no cache reset, the lock stays free", async () => {
    const before = await everything(world.main);
    await check();
    assert.deepEqual(await everything(world.main), before);
    assert.deepEqual([world.harness.sent.length, world.harness.resets, world.harness.points.length], [0, 0, 0]);
    assert.ok("runId" in await runOnce(world), "nothing holds the lock");
  });

  test("an empty database: the source's names, what waits for an answer and the questions it would ask", async () => {
    const preview = await check();
    assert.deepEqual(preview.rows.map((row) => [row.date, row.home, row.away, row.state]), [
      ["2026-05-31", CLUBS.black.name, CLUBS.opponent.name, "new"],
      ["2026-06-06", CLUBS.black.name, CLUBS.orange.name, "new"],
      ["2026-06-21", CLUBS.black.name, "Svešie", "waiting"],
    ]);
    assert.deepEqual(preview.rows[2].notes, ["nezināms pretinieks: Svešie", "nezināma vieta: Svešā halle"]);
    assert.deepEqual([preview.counts.newGames, preview.counts.changedGames, preview.counts.questions, preview.counts.protocols], [2, 0, 2, 2]);
    assert.ok(preview.asks.some((ask) => ask.endsWith(": Svešie")) && preview.asks.some((ask) => ask.endsWith(": Svešā halle")));

    setTeamPage(world, BLACK_TEAM_URL, CLUBS.black, [played, shared, stranger], [rosterRow(PEOPLE.striker)]);
    assert.ok((await check()).asks.includes(`Spēlētājs pazudis no avota sastāva: ${PEOPLE.midfielder.name}`));
  });

  test("a game another source already created is only tied to this one: not shown or counted as changed", async () => {
    await checkAndSave();
    const preview = await check(world, world.sync.sources.orange);
    assert.equal(stateOf(preview, "2026-06-06"), "linked");
    assert.deepEqual(preview.rows[0].notes, [`izveidota no „${CLUBS.black.name}”; tiks piesaistīta arī šim avotam`]);
    assert.deepEqual([preview.counts.newGames, preview.counts.changedGames], [0, 0]);
  });

  test("after a save: known games are the same, a changed value differs, a deleted one is not created, a gone one is missing", async () => {
    await checkAndSave();
    const again = await check();
    assert.deepEqual([stateOf(again, "2026-05-31"), stateOf(again, "2026-06-06")], ["same", "same"]);
    assert.deepEqual([again.counts.newGames, again.counts.changedGames, again.counts.questions], [0, 0, 0], "open questions are not asked twice");

    pages(world, [{ ...played, score: [3, 1] }, stranger]);
    const changed = await check();
    assert.equal(stateOf(changed, "2026-05-31"), "differs");
    assert.deepEqual(changed.rows[0].notes, ["rezultāts: 2:1 → 3:1"]);
    assert.equal(stateOf(changed, "2026-06-06"), "missing");

    await world.main.insert(schema.syncIgnoredGames).values({ sourceType: "lff", externalId: "9040", label: "dzēsta", createdAt: START });
    pages(world, [played, shared, { ...played, id: "9040", date: "2026-06-25", protocol: null, score: null }]);
    assert.equal(stateOf(await check(), "2026-06-25"), "ignored");
  });

  test("a page not read is an error with nothing to save; a list read in part says so", async () => {
    delete world.pages[BLACK_TEAM_URL];
    const failed = await loadSourcePreview(world.harness.deps, world.sync.sources.black);
    assert.equal(failed.state, "error");
    const refused = await handleSaveCheck({ sourceId: world.sync.sources.black, fingerprint: "x" }, env);
    assert.deepEqual([refused.ok, scheduled.length], [false, 0]);
    assert.match(refused.message, /Avots nav nolasīts: .*Nekas nav saglabāts/);
    // A page reloaded while the save was at work reads the reason, once.
    assert.equal(isSaving(world.sync.sources.black), false);
    assert.equal(takeSaveRefusal(world.sync.sources.black), refused.message);
    assert.equal(takeSaveRefusal(world.sync.sources.black), null);

    setTeamPage(world, BLACK_TEAM_URL, CLUBS.black, [played, { ...shared, date: "2026-06-07" }]);
    world.pages[BLACK_TEAM_URL] = String(world.pages[BLACK_TEAM_URL]).replace('<div class="h8">2026</div>', '<div class="h8">?</div>');
    const partial = await check();
    assert.equal(partial.partial, true);
    assert.ok(partial.problems.length > 0);
  });
});

describe("«Saglabāt»", () => {
  test("writes what an ordinary run of this one connection writes, and sends no letter", async () => {
    const other = await createSyncWorld();
    other.harness.clock = START;
    pages(other);
    await runOnce(other, { kind: "source", sourceId: other.sync.sources.black });

    const { outcome } = await checkAndSave();
    assert.deepEqual([outcome.ok, outcome.message, outcome.sourceIds], [true, OUTCOME_TEXTS.saving, [world.sync.sources.black]]);
    // The journal and the photos are stamped with the wall clock. The save by hand also journals who started it, which
    // shifts the journal's row numbers.
    const data = async (database: SyncWorld["main"]) => {
      const dump = await dumpData(database);
      const journal = (dump.audit_log as (typeof schema.auditLog.$inferSelect)[]).filter((row) => row.tableName !== "sync_runs");
      return JSON.parse(JSON.stringify({ ...dump, audit_log: journal.map((row) => ({ ...row, id: 0 })) }, (key, value) => (key === "createdAt" ? 0 : value)));
    };
    assert.deepEqual(await data(world.main), await data(other.main));
    const questions = async (database: SyncWorld["main"]) => (await proposalRows(database)).map((row) => [row.kind, row.subjectKey, row.status, row.afterJson]);
    assert.deepEqual(await questions(world.main), await questions(other.main));
    const runs = await runRows(world.main);
    assert.deepEqual(runs.map((row) => [row.sourceId, row.status, row.emailStatus]), [
      [null, "success", null], [world.sync.sources.black, "success", null],
    ]);
    assert.ok(runs[0].proposalsCount > 0, "there were new questions, and still no letter");
    assert.equal(world.harness.sent.length, 0);
    assert.equal((await world.main.select().from(schema.syncRequests).where(eq(schema.syncRequests.runId, runs[0].id))).length > 0, true);
  });

  test("a manual edit between the check and the save: nothing is written, no run starts", async () => {
    await checkAndSave();
    pages(world, [{ ...played, score: [3, 1] }, shared, stranger]);
    const preview = await check();
    const [game] = await gameRows(world.main).then((rows) => rows.filter((row) => row.date === "2026-05-31"));
    await withWrite({ actor: "admin", userId: TEST_ADMIN_ID, afterCommit: () => {} }, (writer) => writer.update(schema.games, { id: game.id }, { homeScore: 4 }), world.main);
    const before = await everything(world.main);
    const outcome = await handleSaveCheck({ sourceId: world.sync.sources.black, fingerprint: preview.fingerprint }, env);
    assert.deepEqual([outcome.ok, outcome.stale, outcome.message, scheduled.length], [false, true, OUTCOME_TEXTS.stalePreview, 0]);
    assert.deepEqual(await everything(world.main), before);
  });

  test("a run is going: the save is refused at once, without asking the source anything", async () => {
    const preview = await check();
    let later: (() => Promise<void>) | undefined;
    await startSyncRun({ kind: "all" }, null, world.harness.deps, runSync, (callback) => { later = callback; });
    const fetcher = world.harness.deps.fetcher as ReturnType<typeof createMapFetcher>;
    const asked = fetcher.requests.length;
    const outcome = await handleSaveCheck({ sourceId: world.sync.sources.black, fingerprint: preview.fingerprint }, env);
    assert.equal(outcome.ok, false);
    assert.match(outcome.message, /^Ielāde jau notiek kopš /);
    assert.deepEqual([fetcher.requests.length - asked, scheduled.length], [0, 0]);
    await later!();
  });

  test("the source changes between the check and the save: nothing is written", async () => {
    const preview = await check();
    pages(world, [{ ...played, time: "10:30" }, shared, stranger]);
    const outcome = await handleSaveCheck({ sourceId: world.sync.sources.black, fingerprint: preview.fingerprint }, env);
    assert.equal(outcome.stale, true);
    assert.equal((await runRows(world.main)).length, 0);
  });

  test("a change after the run started is found by the run itself: a partial row and no data", async () => {
    await checkAndSave();
    pages(world, [{ ...played, score: [3, 1] }, shared, stranger]);
    const preview = await check();
    const outcome = await handleSaveCheck({ sourceId: world.sync.sources.black, fingerprint: preview.fingerprint }, env);
    assert.equal(outcome.ok, true, outcome.message);
    const [game] = await gameRows(world.main).then((rows) => rows.filter((row) => row.date === "2026-05-31"));
    await withWrite({ actor: "admin", userId: TEST_ADMIN_ID, afterCommit: () => {} }, (writer) => writer.update(schema.games, { id: game.id }, { homeScore: 4 }), world.main);
    const before = await dumpData(world.main);
    await scheduled.pop()!();
    assert.deepEqual(await dumpData(world.main), before);
    const row = (await runRows(world.main)).at(-1)!;
    assert.deepEqual([row.sourceId, row.status, row.errorText], [world.sync.sources.black, "partial", STALE_PREVIEW_TEXT]);
  });
});

describe("a source read only by hand", () => {
  beforeEach(async () => {
    await setScheduled(world.sync.sources.orange, false);
  });

  test("the schedule skips it and holds nothing back for it; saving its check by hand works", async () => {
    await runOnce(world);
    assert.deepEqual((await runRows(world.main)).map((row) => row.sourceId), [null, world.sync.sources.black]);

    // Orange links the shared game by its own save, then the schedule alone moves the game's time.
    await checkAndSave(world, world.sync.sources.orange);
    const links = await world.main.select().from(schema.gameSources);
    assert.ok(links.some((link) => link.sourceId === world.sync.sources.orange));
    pages(world, [played, { ...shared, time: "12:00" }, stranger]);
    await runOnce(world);
    const [derby] = await gameRows(world.main).then((rows) => rows.filter((row) => row.date === "2026-06-06"));
    assert.equal(derby.startTime, "12:00", "the unscheduled connection gives no consent and withholds none");
    assert.equal((await proposalRows(world.main)).some((row) => row.kind === "game_missing"), false);
  });

  test("in its own save the scheduled connection still counts: a shared game waits for a run that reads both", async () => {
    await setScheduled(world.sync.sources.orange, true);
    await runOnce(world);
    await setScheduled(world.sync.sources.orange, false);
    await setScheduled(world.sync.sources.black, true);
    setTeamPage(world, ORANGE_TEAM_URL, CLUBS.orange, [{ ...shared, time: "13:00" }], [rosterRow(PEOPLE.orangePlayer)]);
    const { preview } = await checkAndSave(world, world.sync.sources.orange);
    assert.match(preview.rows[0].notes.join(" "), /kopīgā ielāde/);
    const [derby] = await gameRows(world.main).then((rows) => rows.filter((row) => row.date === "2026-06-06"));
    assert.equal(derby.startTime, "11:00");
  });
});

test("a list that cannot be read closes its row at once, while the run goes on", async () => {
  delete world.pages[BLACK_TEAM_URL];
  let seen: [number | null, string][] = [];
  world.harness.hooks[`read:${world.sync.sources.orange}`] = async () => {
    seen = (await runRows(world.other)).map((row) => [row.sourceId, row.status]);
  };
  await runOnce(world);
  assert.deepEqual(seen, [[null, "running"], [world.sync.sources.black, "error"], [world.sync.sources.orange, "running"]]);
});
