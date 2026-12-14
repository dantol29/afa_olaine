import assert from "node:assert/strict";
import { beforeEach, describe, test } from "node:test";

import { and, eq } from "drizzle-orm";

import * as schema from "@/db/schema";
import { buildCards, cardReady, QUESTION_KINDS } from "@/lib/admin-sync/cards";
import { handleCreateAll } from "@/lib/admin-sync/handlers";
import { OUTCOME_TEXTS } from "@/lib/admin-sync/outcome";
import { violaCalendarPath } from "@/lib/sync/parsers/viola/calendar";
import { toStoredProposal } from "@/lib/sync/proposals/store";
import { START } from "@/lib/sync/run/run-test-support";
import { applyAnswers, applyProposal, CHOICE_TEXTS, type Choice, isCalendarDate, rejectProposal, viewOf } from "@/lib/sync/proposals/answer";
import { proposalVersion } from "@/lib/sync/proposals/version";
import { withWrite } from "@/lib/write/audit-write";
import { BLACK_TEAM_URL, ORANGE_TEAM_URL, PEOPLE } from "../../../../test/sync-database";
import type { PageEvent, PageGame, PageReport } from "../../../../test/sync-pages";
import {
  auditRows, CLUBS, createSyncWorld, dumpData, gameRows, proposalRows, runOnce, setProtocol, setTeamPage, type SyncWorld,
} from "../../../../test/sync-run";
import { readSyncFixture } from "../../../../test/sync-fixtures";
import { TEST_ADMIN_ID } from "../../../../test/db";

// Answers to the sync's proposals and questions on a real database file, between real runs of the pipeline: what
// "apply" and "reject" write (and as whom), a stale or out-of-date answer, and that the next run neither undoes the
// answer nor asks the same again. The clock is START (2026-06-01, 12:00 in Riga): 9001 started the day before (inside
// the 48-hour window), 9002 (Black against Orange) and 9003 are ahead. Every name is invented.

const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;
const played: PageGame = {
  id: "9001", date: "2026-05-31", time: "10:00", home: CLUBS.black, away: CLUBS.opponent, score: [2, 1], protocol: "/speles/game-9001/",
};
const shared: PageGame = { id: "9002", date: "2026-06-06", time: "11:00", home: CLUBS.black, away: CLUBS.orange, protocol: "/speles/game-9002/" };
const orangeOnly: PageGame = { id: "9003", date: "2026-06-07", time: "12:00", home: CLUBS.otherOpponent, away: CLUBS.orange, protocol: "/speles/game-9003/" };

const striker = { name: PEOPLE.striker.name, id: PEOPLE.striker.lffId };
const midfielder = { name: PEOPLE.midfielder.name, id: PEOPLE.midfielder.lffId };
const awayGoal: PageEvent = { side: "away", kind: "goal", minute: 60, player: { name: "Viesis Vārtnieks" } };
const goalsOf = (first: PageEvent["player"], second: PageEvent["player"]): PageEvent[] => [
  { side: "home", kind: "goal", minute: null, player: first }, { side: "home", kind: "goal", minute: null, player: second }, awayGoal,
];
const rosterRow = (person: { name: string; lffId: string; birthdate: string }) => ({ personId: person.lffId, name: person.name, birthDate: person.birthdate });
const BLACK_ROSTER = [rosterRow(PEOPLE.striker), rosterRow(PEOPLE.midfielder)];

let world: SyncWorld;

const blackPage = (games: PageGame[], roster = BLACK_ROSTER) => setTeamPage(world, BLACK_TEAM_URL, CLUBS.black, games, roster);
const orangePage = (games: PageGame[]) => setTeamPage(world, ORANGE_TEAM_URL, CLUBS.orange, games, [rosterRow(PEOPLE.orangePlayer)]);

function standardPages() {
  blackPage([played, shared]);
  orangePage([shared, orangeOnly]);
  setProtocol(world, played, goalsOf(striker, striker));
  setProtocol(world, shared, [], []);
  setProtocol(world, orangeOnly, [], []);
}

beforeEach(async () => {
  world = await createSyncWorld();
  world.harness.clock = START;
  standardPages();
});

const options = () => ({ userId: TEST_ADMIN_ID, db: world.main, afterCommit: () => {}, now: () => world.harness.clock });
type Row = typeof schema.syncProposals.$inferSelect;
const apply = (row: Row, choice?: Choice) => applyProposal({ proposalId: row.id, version: proposalVersion(row), choice }, options());
const reject = (row: Row) => rejectProposal({ proposalId: row.id, version: proposalVersion(row) }, options());
const nextRun = async () => {
  world.harness.clock += HOUR;
  await runOnce(world);
};
const openProposals = async () => (await proposalRows(world.main)).filter((row) => row.status === "open");
const onlyOpen = async (kind: string) => {
  const rows = (await openProposals()).filter((row) => row.kind === kind);
  assert.equal(rows.length, 1, `one open ${kind}`);
  return rows[0];
};
const proposal = async (id: number) => (await proposalRows(world.main)).find((row) => row.id === id)!;
const gamesOn = async (date: string) => (await gameRows(world.main)).filter((game) => game.date === date);
const journalSince = async (mark: number) => (await auditRows(world.main)).filter((row) => row.id > mark)
  .map((row) => [row.tableName, row.action, row.actor, row.actorSourceId]);
const journalMark = async () => (await auditRows(world.main)).at(-1)?.id ?? 0;
const adminEdit = (table: typeof schema.games, id: number, values: Partial<typeof schema.games.$inferInsert>) =>
  withWrite({ actor: "admin", userId: TEST_ADMIN_ID, afterCommit: () => {} }, (writer) => writer.update(table, { id }, values), world.main);

/** Two more runs on the same pages: the first may still settle, the second must change nothing and ask nothing new. */
async function assertSettled() {
  await nextRun();
  const before = await dumpData(world.main);
  const proposalsBefore = await proposalRows(world.main);
  await nextRun();
  assert.deepEqual(await dumpData(world.main), before, "a repeat run changes nothing");
  assert.deepEqual((await proposalRows(world.main)).map((row) => [row.id, row.status, row.afterJson]),
    proposalsBefore.map((row) => [row.id, row.status, row.afterJson]), "and asks nothing new");
}

describe("the version of a proposal", () => {
  const row = { id: 7, kind: "manual_differs", subjectKey: "game:3|startTime", beforeJson: "\"13:00\"", afterJson: "\"11:00\"", status: "open" };
  test("is the same for the same content, whatever else of the row moved", () => {
    assert.equal(proposalVersion(row), proposalVersion({ ...row }));
    assert.equal(proposalVersion(row), proposalVersion({ ...row, lastSeenAt: 99, message: "cits teksts" } as typeof row));
  });
  test("moves with the content or the state", () => {
    const base = proposalVersion(row);
    for (const changed of [{ afterJson: "\"12:00\"" }, { beforeJson: "\"14:00\"" }, { status: "applied" }, { subjectKey: "game:3|date" }, { id: 8 }]) {
      assert.notEqual(proposalVersion({ ...row, ...changed }), base, JSON.stringify(changed));
    }
  });
});

describe("a field the admin set by hand (manual_differs)", () => {
  let derbyId: number;
  let question: Row;
  beforeEach(async () => {
    await runOnce(world);
    [{ id: derbyId }] = await gamesOn(shared.date);
    await adminEdit(schema.games, derbyId, { startTime: "13:00" });
    await nextRun();
    question = await onlyOpen("manual_differs");
    assert.deepEqual([question.subjectKey, question.beforeJson, question.afterJson], [`game:${derbyId}|startTime`, "\"13:00\"", "\"11:00\""]);
  });

  test("apply: the source's value is written by the sync of the connection; the next runs keep it and ask nothing", async () => {
    const mark = await journalMark();
    assert.deepEqual(await apply(question), { ok: true });
    assert.equal((await gamesOn(shared.date))[0].startTime, "11:00");
    assert.deepEqual(await journalSince(mark), [["games", "update", "sync", world.sync.sources.black]]);
    const after = await proposal(question.id);
    assert.deepEqual([after.status, after.resolvedAt, after.afterJson], ["applied", world.harness.clock, question.afterJson]);
    await assertSettled();
    assert.deepEqual(await openProposals(), []);
  });

  test("reject: only the status changes; `after_json` stays and the question does not come back on the next runs", async () => {
    const mark = await journalMark();
    assert.deepEqual(await reject(question), { ok: true });
    const after = await proposal(question.id);
    assert.deepEqual([after.status, after.afterJson, after.beforeJson], ["rejected", question.afterJson, question.beforeJson]);
    assert.deepEqual(await journalSince(mark), [["sync_proposals", "update", "admin", null]], "only the click");
    assert.equal((await gamesOn(shared.date))[0].startTime, "13:00");
    await assertSettled();
    assert.deepEqual(await openProposals(), []);
    assert.equal((await proposalRows(world.main)).length, 1, "not created again");
  });

  test("a new «becomes» from the source between opening and pressing: both buttons are refused with the new difference", async () => {
    blackPage([played, { ...shared, time: "12:00" }]);
    orangePage([{ ...shared, time: "12:00" }, orangeOnly]);
    await nextRun();
    for (const press of [apply, reject]) {
      const result = await press(question);
      assert.ok("stale" in result);
      assert.equal(result.stale.current?.after, "12:00");
      assert.equal(result.stale.current?.status, "open");
    }
    assert.equal((await gamesOn(shared.date))[0].startTime, "13:00");
  });

  test("a second tab: the same answer pressed again is refused as stale, nothing is written twice", async () => {
    assert.deepEqual(await apply(question), { ok: true });
    const mark = await journalMark();
    const again = await apply(question);
    assert.ok("stale" in again && again.stale.current?.status === "applied");
    const rejected = await reject(question);
    assert.ok("stale" in rejected);
    assert.deepEqual(await journalSince(mark), []);
  });

  test("the admin edited the game by hand meanwhile: refused with the fresh data, the proposal is outdated, nothing written", async () => {
    await adminEdit(schema.games, derbyId, { startTime: "14:00" });
    const mark = await journalMark();
    const result = await apply(question);
    assert.ok("stale" in result);
    assert.equal(result.stale.current?.status, "outdated");
    assert.equal((await gamesOn(shared.date))[0].startTime, "14:00");
    assert.deepEqual(await journalSince(mark), []);
  });

  test("the connection was turned off: apply is refused, reject still works", async () => {
    await world.main.update(schema.sources).set({ isEnabled: false }).where(eq(schema.sources.id, world.sync.sources.black));
    assert.deepEqual(await apply(question), { refused: "disabled" });
    assert.equal((await proposal(question.id)).status, "open");
    assert.deepEqual(await reject(question), { ok: true });
  });
});

describe("connections disagree (sources_disagree)", () => {
  test("«take Black's»: Black's value is written, Orange's proposal is rejected; the next runs keep it and ask nothing", async () => {
    await runOnce(world);
    world.harness.clock = START + 6 * DAY;
    blackPage([played, { ...shared, score: [2, 0] }]);
    orangePage([{ ...shared, score: [2, 1] }, orangeOnly]);
    await runOnce(world);
    const [derby] = await gamesOn(shared.date);
    const rows = (await openProposals()).filter((row) => row.kind === "sources_disagree");
    const black = rows.find((row) => row.sourceId === world.sync.sources.black)!;
    const orange = rows.find((row) => row.sourceId === world.sync.sources.orange)!;
    assert.deepEqual(JSON.parse(black.afterJson!).value, { home: 2, away: 0 });

    const mark = await journalMark();
    assert.deepEqual(await apply(black), { ok: true });
    const game = (await gamesOn(shared.date))[0];
    assert.deepEqual([game.homeScore, game.awayScore], [2, 0]);
    assert.deepEqual(await journalSince(mark), [["games", "update", "sync", world.sync.sources.black]]);
    assert.deepEqual([(await proposal(orange.id)).status, (await proposal(orange.id)).afterJson], ["rejected", orange.afterJson]);
    await assertSettled();
    assert.deepEqual((await openProposals()).filter((row) => row.gameId === derby.id), []);
  });
});

describe("the protocol changed after the window (protocol_changed, requirement 12)", () => {
  test("apply replaces the protocol as the sync (one goal for each player); the next runs change nothing", async () => {
    await runOnce(world);
    const [first] = await gamesOn(played.date);
    world.harness.clock = START + 3 * DAY;
    setProtocol(world, played, goalsOf(striker, midfielder));
    await runOnce(world);
    const question = await onlyOpen("protocol_changed");
    const mark = await journalMark();
    assert.deepEqual(await apply(question), { ok: true });
    const events = await world.main.select().from(schema.gameEvents).where(eq(schema.gameEvents.gameId, first.id));
    const goals = (playerId: number) => events.filter((event) => event.kind === "goal" && event.playerId === playerId).length;
    assert.deepEqual([events.length, goals(world.sync.players.striker), goals(world.sync.players.midfielder)], [3, 1, 1]);
    const journal = await journalSince(mark);
    assert.ok(journal.every(([, , actor, sourceId]) => actor === "sync" && sourceId === world.sync.sources.black));
    assert.deepEqual(journal.at(-1), ["games", "update", "sync", world.sync.sources.black], "the replacement mark");
    await assertSettled();
    assert.deepEqual(await openProposals(), []);
  });
});

describe("«who is it?» in a protocol (requirement 12 with answers)", () => {
  const stranger = { name: "Pēteris Kalniņš" };

  for (const order of [[1, 0], [0, 1]] as const) {
    test(`two goals of two namesakes: two questions, each answer binds its own goal (answered n=${order[0]} first)`, async () => {
      setProtocol(world, played, goalsOf(stranger, stranger));
      await runOnce(world);
      const [first] = await gamesOn(played.date);
      const questions = (await openProposals()).filter((row) => row.kind === "unknown_person").sort((a, b) => a.subjectKey.localeCompare(b.subjectKey));
      assert.deepEqual(questions.map((row) => row.subjectKey.at(-1)), ["0", "1"]);

      const playerOf = [world.sync.players.striker, world.sync.players.midfielder];
      const mark = await journalMark();
      for (const n of order) assert.deepEqual(await apply(questions[n], { kind: "player", playerId: playerOf[n] }), { ok: true });
      const events = (await world.main.select().from(schema.gameEvents).where(eq(schema.gameEvents.gameId, first.id)))
        .filter((event) => event.side === "home").sort((a, b) => (a.sequence ?? 0) - (b.sequence ?? 0));
      assert.deepEqual(events.map((event) => [event.playerId, event.playerName]), [[playerOf[0], null], [playerOf[1], null]]);
      const journal = await journalSince(mark);
      assert.ok(journal.every(([, , actor]) => actor === "sync"), "an answer is no manual edit");
      assert.deepEqual(journal.filter(([table]) => table === "player_aliases").length, 2, "the name variant of each player");
      assert.deepEqual(JSON.parse((await proposal(questions[0].id)).afterJson!).answer, { personId: playerOf[0], side: null });
      await assertSettled();
      assert.deepEqual((await openProposals()).filter((row) => row.kind === "unknown_person"), []);
    });
  }

  test("an answer carries over to the next protocol version: a card added inside the window keeps both goals bound", async () => {
    setProtocol(world, played, goalsOf(stranger, striker));
    await runOnce(world);
    const [first] = await gamesOn(played.date);
    const question = await onlyOpen("unknown_person");
    assert.deepEqual(await apply(question, { kind: "player", playerId: world.sync.players.midfielder }), { ok: true });
    setProtocol(world, played, [...goalsOf(stranger, striker), { side: "away", kind: "yellow", minute: 70, player: { name: "Viesis Vārtnieks" } }]);
    await nextRun();
    const events = await world.main.select().from(schema.gameEvents).where(eq(schema.gameEvents.gameId, first.id));
    assert.equal(events.length, 4, "replaced by the new version");
    const goals = events.filter((event) => event.side === "home").map((event) => event.playerId).sort();
    assert.deepEqual(goals, [world.sync.players.striker, world.sync.players.midfielder].sort());
    assert.deepEqual(await openProposals(), []);
  });

  test("the protocol was replaced while the question stayed open: the answer binds the only matching unbound goal, no one else's", async () => {
    setProtocol(world, played, goalsOf(stranger, striker));
    await runOnce(world);
    const [first] = await gamesOn(played.date);
    const question = await onlyOpen("unknown_person");
    // After the window a new version (the goals swapped, a card added) waits as protocol_changed; applying it replaces
    // the protocol, so the open question is about an older version: only a unique unbound goal of that content fits.
    world.harness.clock = START + 3 * DAY;
    setProtocol(world, played, [...goalsOf(striker, stranger), { side: "away", kind: "yellow", minute: 70, player: { name: "Viesis Vārtnieks" } }]);
    await runOnce(world);
    assert.deepEqual(await apply(await onlyOpen("protocol_changed")), { ok: true });
    const current = await proposal(question.id);
    assert.equal(current.status, "open", "the question stays open across the version change");
    assert.deepEqual(await apply(current, { kind: "player", playerId: world.sync.players.midfielder }), { ok: true });
    const goals = (await world.main.select().from(schema.gameEvents).where(eq(schema.gameEvents.gameId, first.id)))
      .filter((event) => event.kind === "goal" && event.side === "home").sort((a, b) => (a.sequence ?? 0) - (b.sequence ?? 0));
    assert.deepEqual(goals.map((event) => [event.playerId, event.playerName]), [[world.sync.players.striker, null], [world.sync.players.midfielder, null]]);
  });

  test("two unbound goals of the same content after a version change: no guess, the question is outdated", async () => {
    setProtocol(world, played, goalsOf(stranger, striker));
    await runOnce(world);
    const question = await onlyOpen("unknown_person");
    world.harness.clock = START + 3 * DAY;
    setProtocol(world, played, goalsOf(stranger, stranger));
    await runOnce(world);
    // A card stored before the questions were kept: it replaces the rows and leaves the question as it was.
    const card = await onlyOpen("protocol_changed");
    const after = JSON.parse(card.afterJson!);
    delete after.questions;
    const [older] = await world.main.update(schema.syncProposals).set({ afterJson: JSON.stringify(after) }).where(eq(schema.syncProposals.id, card.id)).returning();
    assert.deepEqual(await apply(older), { ok: true });
    const mark = await journalMark();
    const result = await apply(await proposal(question.id), { kind: "player", playerId: world.sync.players.midfielder });
    assert.ok("stale" in result && result.stale.current?.status === "outdated");
    assert.deepEqual((await journalSince(mark)).filter(([table]) => table === "game_events"), []);
  });

  test("an accepted protocol asks its open question again with the new version; the card shown before is refused", async () => {
    setProtocol(world, played, goalsOf(stranger, striker));
    await runOnce(world);
    const question = await onlyOpen("unknown_person");
    world.harness.clock = START + 3 * DAY;
    setProtocol(world, played, goalsOf(stranger, stranger));
    await runOnce(world);
    assert.deepEqual(await apply(await onlyOpen("protocol_changed")), { ok: true });
    const asked = (await openProposals()).filter((row) => row.kind === "unknown_person");
    assert.equal(asked.length, 2);
    assert.ok("stale" in await apply(question, { kind: "player", playerId: world.sync.players.midfielder }));
    assert.deepEqual(await apply(asked.find((row) => row.id === question.id)!, { kind: "player", playerId: world.sync.players.midfielder }), { ok: true });
  });

  test("a deferred goalkeeper: the answer with a new player creates the player (admin) and the line-up row (sync)", async () => {
    const report: PageReport = { home: [{ number: 1, name: "Gatis Nezināmais", goalkeeper: true }, { number: 9, name: PEOPLE.striker.name, captain: true }], away: [] };
    setProtocol(world, played, goalsOf(striker, striker), undefined, report);
    await runOnce(world);
    const [first] = await gamesOn(played.date);
    const question = await onlyOpen("unknown_person");
    assert.match(question.subjectKey, /\|lineup\|/);
    const mark = await journalMark();
    const choice: Choice = { kind: "newPlayer", name: "Gatis Nezināmais", birthdate: "2011-02-03", status: "active", approximateDate: false };
    assert.deepEqual(await apply(question, choice), { ok: true });
    const [keeper] = await world.main.select().from(schema.players).where(eq(schema.players.name, "Gatis Nezināmais"));
    const lineups = await world.main.select().from(schema.gameLineups).where(and(eq(schema.gameLineups.gameId, first.id), eq(schema.gameLineups.playerId, keeper.id)));
    assert.deepEqual(lineups.map((row) => [row.number, row.isGoalkeeper, row.side]), [[1, true, "home"]]);
    assert.deepEqual(await journalSince(mark), [["players", "create", "admin", null], ["game_lineups", "create", "sync", world.sync.sources.black]]);
    await assertSettled();
    assert.deepEqual(await openProposals(), []);
  });

  test("the chosen player was deleted meanwhile: a typed refusal, nothing written, the question stays open", async () => {
    setProtocol(world, played, goalsOf(stranger, striker));
    await runOnce(world);
    const question = await onlyOpen("unknown_person");
    const [gone] = await world.main.insert(schema.players).values({ name: "Dzēsts Spēlētājs", birthdate: "2010-01-01", status: "active", isVisible: true, createdAt: START }).returning();
    await world.main.delete(schema.players).where(eq(schema.players.id, gone.id));
    const mark = await journalMark();
    assert.deepEqual(await apply(question, { kind: "player", playerId: gone.id }), { refused: "missing" });
    assert.deepEqual(await journalSince(mark), []);
    assert.equal((await proposal(question.id)).status, "open");
  });

  test("a roster row nobody knows (who:entry): the player, number and roster row; the next runs do not ask again", async () => {
    blackPage([played, shared], [...BLACK_ROSTER, { personId: "70020", name: "Roberts Jaunais", birthDate: "2011-09-09" }]);
    await runOnce(world);
    const question = await onlyOpen("unknown_person");
    assert.equal(question.subjectKey, `who:entry:${world.sync.entries.black}|70020`);
    const mark = await journalMark();
    assert.deepEqual(await apply(question, { kind: "newPlayer", name: "Roberts Jaunais", birthdate: "2011-09-09", status: "active", approximateDate: false }), { ok: true });
    assert.deepEqual(await journalSince(mark), [
      ["players", "create", "admin", null], ["player_aliases", "create", "sync", world.sync.sources.black],
      ["entry_rosters", "create", "sync", world.sync.sources.black],
    ]);
    await assertSettled();
    assert.deepEqual(await openProposals(), []);
  });
});

describe("is it this game? (same_game)", () => {
  const later: PageGame = { id: "9040", date: "2026-05-30", time: "10:00", home: CLUBS.black, away: CLUBS.opponent, score: [3, 1], protocol: null };
  const manualGame = async (reversed: boolean) => {
    const [row] = await world.main.insert(schema.games).values({
      homeEntryId: reversed ? null : world.sync.entries.black, homeOpponentId: reversed ? world.sync.opponents.main : null,
      awayEntryId: reversed ? world.sync.entries.black : null, awayOpponentId: reversed ? null : world.sync.opponents.main,
      venueId: world.sync.venue, date: later.date, startTime: "10:00", createdAt: START,
    }).returning();
    return row.id;
  };

  for (const reversed of [false, true]) {
    test(`yes (${reversed ? "stored the other way round" : "same orientation"}): the link; the next run fills the score as stored`, async () => {
      const gameId = await manualGame(reversed);
      blackPage([played, shared, later]);
      await runOnce(world);
      const question = await onlyOpen("same_game");
      assert.equal(JSON.parse(question.beforeJson!).candidates[0].reversed, reversed);
      const mark = await journalMark();
      assert.deepEqual(await apply(question, { kind: "sameGame", gameId }), { ok: true });
      assert.deepEqual(await journalSince(mark), [["game_sources", "create", "sync", world.sync.sources.black]]);
      await nextRun();
      const games = await gamesOn(later.date);
      assert.equal(games.length, 1);
      assert.deepEqual([games[0].homeScore, games[0].awayScore], reversed ? [1, 3] : [3, 1]);
      await assertSettled();
      assert.deepEqual(await openProposals(), []);
    });
  }

  test("no: a new game from the observation (sync) with its link; the manual game stays as it was", async () => {
    const gameId = await manualGame(false);
    blackPage([played, shared, later]);
    await runOnce(world);
    const question = await onlyOpen("same_game");
    assert.deepEqual(await apply(question, { kind: "newGame" }), { ok: true });
    const games = await gamesOn(later.date);
    assert.equal(games.length, 2);
    const created = games.find((game) => game.id !== gameId)!;
    const [link] = await world.main.select().from(schema.gameSources).where(eq(schema.gameSources.gameId, created.id));
    assert.deepEqual([link.sourceId, link.externalId], [world.sync.sources.black, "9040"]);
    await nextRun();
    assert.deepEqual([(await gamesOn(later.date)).find((game) => game.id === created.id)!.homeScore], [3]);
    assert.equal((await gamesOn(later.date)).find((game) => game.id === gameId)!.homeScore, null);
    await assertSettled();
    assert.deepEqual(await openProposals(), []);
  });
});

describe("names the sync does not know", () => {
  const stranger: PageGame = { id: "9030", date: "2026-06-21", time: "10:00", home: CLUBS.black, away: { name: "Svešie", clubId: "2999" }, protocol: null };

  test("a new opponent (sync): the next run creates the game against it", async () => {
    blackPage([played, shared, stranger]);
    await runOnce(world);
    const question = await onlyOpen("unknown_opponent");
    const mark = await journalMark();
    assert.deepEqual(await apply(question, { kind: "newOpponent" }), { ok: true });
    assert.deepEqual(await journalSince(mark), [["opponents", "create", "sync", world.sync.sources.black]]);
    await nextRun();
    const [game] = await gamesOn(stranger.date);
    const [opponent] = await world.main.select().from(schema.opponents).where(eq(schema.opponents.name, "Svešie"));
    assert.equal(game.awayOpponentId, opponent.id);
    await assertSettled();
  });

  for (const mode of ["«new» on the question", "«Izveidot visus jaunos»"] as const) {
    test(`${mode}: the new opponent has the question's logo at once, as the source's; the next load changes nothing and asks nothing`, async () => {
      const logo = "https://lff.lv/files/images_comet/xx/0/_resized/svesie_110_110_wg.png";
      blackPage([played, shared, { ...stranger, away: { ...stranger.away, logo } }]);
      await runOnce(world);
      const question = await onlyOpen("unknown_opponent");
      const mark = await journalMark();
      if (mode === "«new» on the question") assert.deepEqual(await apply(question, { kind: "newOpponent" }), { ok: true });
      else assert.deepEqual(await handleCreateAll({ items: [{ proposalId: question.id, version: proposalVersion(question) }] }, { ...options(), createDeps: () => { throw new Error("no run here"); } }), { ok: true, message: OUTCOME_TEXTS.createdAll(1) });
      assert.deepEqual(await journalSince(mark), [["photos", "create", "sync", world.sync.sources.black], ["opponents", "create", "sync", world.sync.sources.black]]);
      const logoOf = async () => (await world.main.select({ url: schema.photos.url }).from(schema.opponents)
        .innerJoin(schema.photos, eq(schema.photos.id, schema.opponents.logoPhotoId)).where(eq(schema.opponents.name, "Svešie")))[0]?.url;
      assert.equal(await logoOf(), logo);
      await nextRun();
      assert.equal((await gamesOn(stranger.date)).length, 1);
      assert.equal(await logoOf(), logo);
      assert.deepEqual(await openProposals(), []);
      await assertSettled();
    });
  }

  test("a question without a logo address makes an opponent without a logo", async () => {
    blackPage([played, shared, stranger]);
    await runOnce(world);
    const question = await onlyOpen("unknown_opponent");
    const [bare] = await world.main.update(schema.syncProposals).set({ afterJson: JSON.stringify({ ...JSON.parse(question.afterJson!), logoUrl: null }) })
      .where(eq(schema.syncProposals.id, question.id)).returning();
    assert.deepEqual(await apply(bare, { kind: "newOpponent" }), { ok: true });
    const [opponent] = await world.main.select().from(schema.opponents).where(eq(schema.opponents.name, "Svešie"));
    assert.equal(opponent.logoPhotoId, null);
  });

  test("an opponent on file: the name variant; the next run plays against that opponent", async () => {
    blackPage([played, shared, stranger]);
    await runOnce(world);
    assert.deepEqual(await apply(await onlyOpen("unknown_opponent"), { kind: "opponent", opponentId: world.sync.opponents.other }), { ok: true });
    await nextRun();
    assert.equal((await gamesOn(stranger.date))[0].awayOpponentId, world.sync.opponents.other);
  });

  test("an unknown venue → a new venue (sync); the next run creates the game there", async () => {
    const elsewhere: PageGame = { ...stranger, away: CLUBS.opponent, venue: "Jaunais laukums" };
    blackPage([played, shared, elsewhere]);
    await runOnce(world);
    assert.deepEqual(await gamesOn(elsewhere.date), []);
    assert.deepEqual(await apply(await onlyOpen("unknown_venue"), { kind: "newVenue" }), { ok: true });
    await nextRun();
    const [venue] = await world.main.select().from(schema.venues).where(eq(schema.venues.name, "Jaunais laukums"));
    assert.equal((await gamesOn(elsewhere.date))[0].venueId, venue.id);
    await assertSettled();
  });

  test("a new game without a venue: the game is the sync's, only the venue the admin picked is the admin's; the next run takes it over", async () => {
    const noVenue: PageGame = { id: "9010", date: "2026-06-20", time: "10:00", home: CLUBS.black, away: CLUBS.opponent, venue: null, protocol: null };
    blackPage([played, shared, noVenue]);
    await runOnce(world);
    const question = await onlyOpen("no_venue");
    assert.deepEqual(await apply(question, { kind: "newGame" }), { error: "Norādiet, kur notiek spēle." });
    const mark = await journalMark();
    assert.deepEqual(await apply(question, { kind: "newGame", venueId: world.sync.venue }), { ok: true });
    assert.deepEqual(await journalSince(mark), [
      ["games", "create", "sync", world.sync.sources.black], ["games", "update", "admin", null], ["game_sources", "create", "sync", world.sync.sources.black],
    ]);
    const marked = (await auditRows(world.main)).filter((row) => row.actor === "admin").at(-1)!;
    assert.deepEqual([JSON.parse(marked.beforeJson!), JSON.parse(marked.afterJson!)], [{ venue_id: world.sync.venue }, { venue_id: world.sync.venue }], "only the venue is the admin's");
    await assertSettled();
    assert.equal((await gamesOn(noVenue.date)).length, 1);
  });
});

describe("a game gone from the source (game_missing)", () => {
  let gameId: number;
  let question: Row;
  beforeEach(async () => {
    await runOnce(world);
    [{ id: gameId }] = await gamesOn(played.date);
    blackPage([shared]);
    await nextRun();
    question = await onlyOpen("game_missing");
  });

  test("cancel: the admin's change; the next runs do not ask again", async () => {
    const mark = await journalMark();
    assert.deepEqual(await apply(question, { kind: "cancelGame" }), { ok: true });
    assert.deepEqual(await journalSince(mark), [["games", "update", "admin", null]]);
    assert.equal((await gamesOn(played.date))[0].status, "cancelled");
    await assertSettled();
    assert.deepEqual(await openProposals(), []);
  });

  test("remove the link: the admin's change; the next runs do not ask again", async () => {
    const mark = await journalMark();
    assert.deepEqual(await apply(question, { kind: "unlinkGame" }), { ok: true });
    assert.deepEqual(await journalSince(mark), [["game_sources", "delete", "admin", null]]);
    assert.deepEqual(await world.main.select().from(schema.gameSources).where(eq(schema.gameSources.gameId, gameId)), []);
    await assertSettled();
    assert.deepEqual(await openProposals(), []);
  });

  test("a choice that does not fit is an error, nothing written", async () => {
    assert.deepEqual(await apply(question), { error: "Šim jautājumam neder šāda atbilde." });
    assert.equal((await proposal(question.id)).status, "open");
  });
});

describe("an opponent's logo the admin set (logo_manual, requirement 14)", () => {
  let question: Row;
  let sourceLogo: string;
  beforeEach(async () => {
    await runOnce(world);
    const [own] = await world.main.insert(schema.photos).values({ url: "/uploads/logos/izdomajums.png", createdAt: START }).returning();
    await withWrite({ actor: "admin", userId: TEST_ADMIN_ID, afterCommit: () => {} }, (writer) => writer.update(schema.opponents, { id: world.sync.opponents.main }, { logoPhotoId: own.id }), world.main);
    await nextRun();
    question = await onlyOpen("logo_manual");
    sourceLogo = JSON.parse(question.afterJson!);
  });
  const logo = async () => (await world.main.select({ url: schema.photos.url }).from(schema.opponents)
    .leftJoin(schema.photos, eq(schema.photos.id, schema.opponents.logoPhotoId)).where(eq(schema.opponents.id, world.sync.opponents.main)))[0].url;

  test("apply: the source's address becomes the logo (sync); the addresses stay only in the proposal's was / becomes", async () => {
    assert.match(sourceLogo, /^https:\/\/lff\.lv\//);
    assert.deepEqual(await apply(question), { ok: true });
    assert.equal(await logo(), sourceLogo);
    const row = await proposal(question.id);
    assert.deepEqual([row.status, JSON.parse(row.beforeJson!), JSON.parse(row.afterJson!)], ["applied", "/uploads/logos/izdomajums.png", sourceLogo]);
    const logged = (await auditRows(world.main)).filter((entry) => entry.tableName === "opponents").at(-1)!;
    assert.deepEqual([logged.actor, logged.actorSourceId], ["sync", world.sync.sources.black]);
    await assertSettled();
    assert.deepEqual(await openProposals(), []);
  });

  test("an address the connection may not use (not https, another host) is refused; nothing is written", async () => {
    for (const url of ["http://lff.lv/files/logo.png", "https://example.com/logo.png"]) {
      const [bad] = await world.main.update(schema.syncProposals).set({ afterJson: JSON.stringify(url) }).where(eq(schema.syncProposals.id, question.id)).returning();
      const photos = (await world.main.select().from(schema.photos)).length;
      const mark = await journalMark();
      assert.deepEqual(await apply(bad), { refused: "address" });
      assert.deepEqual([(await world.main.select().from(schema.photos)).length, await journalSince(mark), await logo()], [photos, [], "/uploads/logos/izdomajums.png"]);
      assert.equal((await proposal(question.id)).status, "open");
    }
  });
});

describe("kinds that can only be rejected", () => {
  test("apply of a roster player missing from the source is refused as unsupported; reject works", async () => {
    const [row] = await world.main.insert(schema.syncProposals).values({
      sourceId: world.sync.sources.black, kind: "roster_missing", subjectKey: `who:entry:${world.sync.entries.black}|70001`, message: "x",
      beforeJson: "{}", status: "open", lastSeenAt: START, createdAt: START,
    }).returning();
    assert.deepEqual(await apply(row), { refused: "unsupported" });
    assert.deepEqual(await reject(row), { ok: true });
  });
});

describe("«Saglabāt»: several answers at once (applyAnswers)", () => {
  test("all or nothing: one stale answer writes none; the stale one comes back as it is now", async () => {
    const stranger = { name: "Pēteris Kalniņš" };
    setProtocol(world, played, goalsOf(stranger, stranger));
    await runOnce(world);
    const questions = (await openProposals()).filter((row) => row.kind === "unknown_person").sort((a, b) => a.subjectKey.localeCompare(b.subjectKey));
    const answers = { [questions[0].id]: { kind: "player", playerId: world.sync.players.striker }, [questions[1].id]: { kind: "player", playerId: world.sync.players.midfielder } } as const;
    const mark = await journalMark();
    const stale = await applyAnswers({ answers, versions: { [questions[0].id]: proposalVersion(questions[0]), [questions[1].id]: "old" } }, options());
    assert.ok("stale" in stale);
    assert.deepEqual(stale.stale.current.map((view) => [view.id, view.status]), [[questions[1].id, "open"]]);
    assert.deepEqual(await journalSince(mark), []);
    assert.deepEqual((await openProposals()).length, 2);

    const done = await applyAnswers({ answers, versions: Object.fromEntries(questions.map((row) => [row.id, proposalVersion(row)])) }, options());
    assert.deepEqual(done, { ok: { applied: 2 } });
    await assertSettled();
    assert.deepEqual(await openProposals(), []);
  });
});

describe("more questions about people and sides", () => {
  const stranger = { name: "Pēteris Kalniņš" };

  test("the admin bound one of two identical goals by hand: the other answer binds the remaining goal, never the admin's", async () => {
    setProtocol(world, played, goalsOf(stranger, stranger));
    await runOnce(world);
    const [first] = await gamesOn(played.date);
    const questions = (await openProposals()).filter((row) => row.kind === "unknown_person").sort((a, b) => a.subjectKey.localeCompare(b.subjectKey));
    const homeGoals = async () => (await world.main.select().from(schema.gameEvents).where(eq(schema.gameEvents.gameId, first.id)))
      .filter((event) => event.side === "home").sort((a, b) => (a.sequence ?? 0) - (b.sequence ?? 0));
    const [byHand] = await homeGoals();
    await withWrite({ actor: "admin", userId: TEST_ADMIN_ID, afterCommit: () => {} }, (writer) =>
      writer.update(schema.gameEvents, { id: byHand.id }, { playerId: world.sync.players.striker, playerName: null }), world.main);

    assert.deepEqual(await apply(questions[0], { kind: "player", playerId: world.sync.players.midfielder }), { ok: true });
    assert.deepEqual((await homeGoals()).map((event) => event.playerId), [world.sync.players.striker, world.sync.players.midfielder]);
    const second = await apply(questions[1], { kind: "player", playerId: world.sync.players.orangePlayer });
    assert.ok("stale" in second && second.stale.current?.status === "outdated", "no unbound goal is left for it");
    assert.deepEqual((await homeGoals()).map((event) => event.playerId), [world.sync.players.striker, world.sync.players.midfielder]);
  });

  test("reject of a «who is it?»: only the status; the next runs do not ask again", async () => {
    setProtocol(world, played, goalsOf(stranger, striker));
    await runOnce(world);
    const question = await onlyOpen("unknown_person");
    assert.deepEqual(await reject(question), { ok: true });
    assert.equal((await proposal(question.id)).afterJson, question.afterJson);
    await assertSettled();
    assert.deepEqual(await openProposals(), []);
    assert.equal((await proposalRows(world.main)).length, 1);
  });

  for (const newcomer of [false, true]) {
    test(`a deferred coach of ours: ${newcomer ? "a new staff member (admin)" : "a staff member on file"}, the staff row (sync); the next runs agree`, async () => {
      const report: PageReport = { home: [{ number: 9, name: PEOPLE.striker.name }], away: [], homeCoach: "Ilmārs Jaunais Treneris" };
      setProtocol(world, played, goalsOf(striker, striker), undefined, report);
      await runOnce(world);
      const [first] = await gamesOn(played.date);
      const question = await onlyOpen("unknown_person");
      assert.match(question.subjectKey, /\|staff\|/);
      const [coach] = await world.main.select().from(schema.staff).where(eq(schema.staff.name, "Andris Trenerītis"));
      const mark = await journalMark();
      const choice: Choice = newcomer ? { kind: "newStaff", name: "Ilmārs Jaunais Treneris", status: "active" } : { kind: "staff", staffId: coach.id };
      assert.deepEqual(await apply(question, choice), { ok: true });
      const staffRows = await world.main.select().from(schema.gameStaff).where(eq(schema.gameStaff.gameId, first.id));
      assert.equal(staffRows.length, 1);
      assert.deepEqual(await journalSince(mark), newcomer
        ? [["staff", "create", "admin", null], ["game_staff", "create", "sync", world.sync.sources.black]]
        : [["game_staff", "create", "sync", world.sync.sources.black], ["staff_aliases", "create", "sync", world.sync.sources.black]]);
      await assertSettled();
      assert.deepEqual(await openProposals(), []);
    });
  }

  test("«which side?» from a real run: a missed penalty without line-ups; the event on the chosen side with our player, kept by the next runs", async () => {
    const missed: PageEvent = { side: "home", kind: "missedPenalty", minute: 77, player: { name: "Bez Puses" } };
    setProtocol(world, played, [...goalsOf(striker, striker), missed]);
    await runOnce(world);
    const [first] = await gamesOn(played.date);
    const question = await onlyOpen("side_unknown");
    assert.match(question.subjectKey, new RegExp(`^side:game:${first.id}\\|`));
    const journal = await journalMark();
    assert.deepEqual(await apply(question, { kind: "side", side: "home", playerId: world.sync.players.striker }), { ok: true });
    assert.deepEqual(await journalSince(journal), [
      ["game_events", "create", "sync", world.sync.sources.black], ["player_aliases", "create", "sync", world.sync.sources.black],
    ]);
    const missedRows = async () => (await world.main.select().from(schema.gameEvents).where(eq(schema.gameEvents.gameId, first.id)))
      .filter((event) => event.minute === 77).map(({ kind, side, playerId, playerName }) => ({ kind, side, playerId, playerName }));
    const stored = await missedRows();
    assert.deepEqual(stored.map((event) => [event.side, event.playerId, event.playerName]), [["home", world.sync.players.striker, null]]);
    const answered = toStoredProposal(await proposal(question.id));
    assert.deepEqual([answered.answerSide, answered.answerPersonId], ["home", world.sync.players.striker]);
    await assertSettled();
    assert.deepEqual(await missedRows(), stored, "the next protocol build makes the same row");
    assert.deepEqual(await openProposals(), []);
  });
});

describe("more questions about names and games", () => {
  test("name and number point at different records (id_conflict) → «it is our entry»: the next runs place the game", async () => {
    const odd: PageGame = { id: "9050", date: "2026-06-22", time: "10:00", home: CLUBS.black, away: { name: CLUBS.opponent.name, clubId: CLUBS.orange.clubId }, protocol: null };
    blackPage([played, shared, odd]);
    await runOnce(world);
    const question = await onlyOpen("id_conflict");
    const mark = await journalMark();
    assert.deepEqual(await apply(question, { kind: "entry", entryId: world.sync.entries.orange }), { ok: true });
    assert.deepEqual(await journalSince(mark), [
      ["entry_aliases", "create", "sync", world.sync.sources.black], ["entry_aliases", "create", "sync", world.sync.sources.black],
    ], "the name and the number as the entry's");
    await assertSettled();
    assert.equal((await gamesOn(odd.date))[0]?.awayEntryId, world.sync.entries.orange);
    assert.deepEqual((await openProposals()).filter((row) => row.kind === "id_conflict"), []);
  });

  test("which team is ours on Viola: the team's number and name become the entry's; the question is not asked again", async () => {
    const tournament = "https://jelgavascempionats.jfcviola.lv/kalendars/?season=9";
    const [viola] = await world.main.insert(schema.sources).values({ entryId: world.sync.entries.black, type: "viola", isEnabled: true, isScheduled: true, createdAt: START }).returning();
    await world.main.insert(schema.sourceLinks).values({ sourceId: viola.id, name: "tournament", url: tournament, createdAt: START });
    world.pages[`https://jelgavascempionats.jfcviola.lv${violaCalendarPath("9")}`] = readSyncFixture("viola/calendar-full.json");
    await runOnce(world, { kind: "source", sourceId: viola.id });
    const question = await onlyOpen("our_team_unknown");
    const mark = await journalMark();
    assert.deepEqual(await apply(question, { kind: "team", externalId: "7" }), { ok: true });
    assert.deepEqual(await journalSince(mark), [["entry_aliases", "create", "sync", viola.id], ["entry_aliases", "create", "sync", viola.id]]);
    world.harness.clock += HOUR;
    await runOnce(world, { kind: "source", sourceId: viola.id });
    assert.deepEqual((await openProposals()).filter((row) => row.kind === "our_team_unknown"), []);
  });

  test("which variant (new_game_variant) → Orange's venue: the game is Orange's; then only Black's value is proposed, once", async () => {
    const [second] = await world.main.insert(schema.venues).values({ name: "Otrais laukums", createdAt: START }).returning();
    orangePage([{ ...shared, venue: "Otrais laukums" }, orangeOnly]);
    await runOnce(world);
    const question = await onlyOpen("new_game_variant");
    const mark = await journalMark();
    assert.deepEqual(await apply(question, { kind: "newGame", sourceId: world.sync.sources.orange }), { ok: true });
    assert.deepEqual(await journalSince(mark), [
      ["games", "create", "sync", world.sync.sources.orange], ["game_sources", "create", "sync", world.sync.sources.black],
      ["game_sources", "create", "sync", world.sync.sources.orange],
    ]);
    const [derby] = await gamesOn(shared.date);
    assert.equal(derby.venueId, second.id);
    await assertSettled();
    assert.deepEqual((await openProposals()).map((row) => [row.kind, row.sourceId, row.subjectKey]),
      [["sources_disagree", world.sync.sources.black, `game:${derby.id}|venueId`]]);
  });

  test("a new game without a time: only the typed time is the admin's; the sync then follows the source's date, asks nothing", async () => {
    const noTime: PageGame = { id: "9011", date: "2026-06-23", time: null, home: CLUBS.black, away: CLUBS.opponent, protocol: null };
    blackPage([played, shared, noTime]);
    await runOnce(world);
    const question = await onlyOpen("no_time");
    assert.deepEqual(await apply(question, { kind: "newGame", time: "25:00" }), { error: "Laiks jānorāda kā HH:MM." });
    const mark = await journalMark();
    assert.deepEqual(await apply(question, { kind: "newGame", time: "15:30" }), { ok: true });
    assert.deepEqual(await journalSince(mark), [
      ["games", "create", "sync", world.sync.sources.black], ["games", "update", "admin", null], ["game_sources", "create", "sync", world.sync.sources.black],
    ]);
    await assertSettled();
    assert.deepEqual((await gamesOn(noTime.date)).map((game) => game.startTime), ["15:30"]);
    assert.deepEqual(await openProposals(), []);
    // The source moves the game a day later: the date is the sync's, so it follows without a question.
    const moved = { ...noTime, date: "2026-06-24" };
    blackPage([played, shared, moved]);
    await nextRun();
    assert.deepEqual((await gamesOn(moved.date)).map((game) => [game.startTime]), [["15:30"]]);
    assert.deepEqual(await openProposals(), []);
  });

  test("taking one connection's protocol after the admin edited it by hand: outdated, the protocol stays", async () => {
    await runOnce(world);
    const [derby] = await gamesOn(shared.date);
    // After the derby each connection has its own protocol page; one goal has a different author on Orange's.
    world.harness.clock = START + 6 * DAY;
    const blackView: PageGame = { ...shared, protocol: "/speles/game-9002-b/" };
    const orangeView: PageGame = { ...shared, protocol: "/speles/game-9002-o/" };
    blackPage([played, blackView]);
    orangePage([orangeView, orangeOnly]);
    setProtocol(world, blackView, [{ side: "home", kind: "goal", minute: 10, player: striker }]);
    setProtocol(world, orangeView, [{ side: "home", kind: "goal", minute: 10, player: midfielder }]);
    await runOnce(world);
    const rows = (await openProposals()).filter((row) => row.kind === "sources_disagree" && row.subjectKey === `game:${derby.id}|protocol`);
    assert.equal(rows.length, 2);
    const black = rows.find((row) => row.sourceId === world.sync.sources.black)!;
    assert.deepEqual(JSON.parse(black.beforeJson!), { rows: { events: [], lineups: [], referees: [], staff: [] }, version: null }, "the stored protocol is the «was»");
    const mark = await journalMark();
    await withWrite({ actor: "admin", userId: TEST_ADMIN_ID, afterCommit: () => {} }, (writer) => writer.insert(schema.gameEvents, {
      gameId: derby.id, kind: "yellow", side: "away", playerId: null, playerName: "Kāds Cits", secondPlayerId: null, secondPlayerName: null,
      minute: 30, addedMinutes: null, second: null, sequence: 1, createdAt: START,
    }), world.main);
    const result = await apply(black);
    assert.ok("stale" in result && result.stale.current?.status === "outdated");
    assert.deepEqual(await journalSince(mark), [["game_events", "create", "admin", null]], "only the admin's own edit");
  });
});

const VIOLA_TOURNAMENT = "https://jelgavascempionats.jfcviola.lv/kalendars/?season=9";
const VIOLA_FIELDS = ["idGame", "Date", "Time", "Ended", "idTeam1", "Team1", "idTeam2", "Team2", "Result1", "Result2", "Place", "League_idLeague", "League", "idSeasonTeam1", "TeamLogo1", "idSeasonTeam2", "TeamLogo2"];
/** A Viola calendar row of Black (team 7) at home against the opponent (team 8); the date as Viola writes it. */
const violaRow = (game: { id: string; date: string; time: string }) =>
  [game.id, game.date, game.time, "0", "7", CLUBS.black.name, "8", CLUBS.opponent.name, "", "", "Parauga stadions", "0", "", "61", "", "62", ""];

/** A Viola connection of Black whose team number is known already, with the calendar of these rows. */
async function addViola(rows: string[][]): Promise<number> {
  const [viola] = await world.main.insert(schema.sources).values({ entryId: world.sync.entries.black, type: "viola", isEnabled: true, isScheduled: true, createdAt: START }).returning();
  await world.main.insert(schema.sourceLinks).values({ sourceId: viola.id, name: "tournament", url: VIOLA_TOURNAMENT, createdAt: START });
  await world.main.insert(schema.entryAliases).values({ ownerId: world.sync.entries.black, kind: "external_id", sourceType: "viola", value: "7", createdAt: START });
  world.pages[`https://jelgavascempionats.jfcviola.lv${violaCalendarPath("9")}`] = JSON.stringify({ total: String(rows.length), shown: rows.length, fields: VIOLA_FIELDS, items: rows });
  return viola.id;
}

describe("guards of the answers", () => {
  test("a Viola game without a number and time: the typed time is the admin's; the next runs take the game by it and ask nothing", async () => {
    const violaId = await addViola([violaRow({ id: "", date: "25.06.2026", time: "" })]);
    await runOnce(world);
    const question = await onlyOpen("no_time");
    assert.equal(question.sourceId, violaId);
    assert.deepEqual(await apply(question, { kind: "newGame", time: "16:00" }), { ok: true });
    await assertSettled();
    const games = await gamesOn("2026-06-25");
    assert.deepEqual(games.map((game) => game.startTime), ["16:00"]);
    const links = await world.main.select().from(schema.gameSources).where(eq(schema.gameSources.gameId, games[0].id));
    assert.deepEqual(links.map((link) => [link.sourceId, link.externalId]), [[violaId, null]]);
    assert.deepEqual(await openProposals(), []);
  });

  describe("«yes, this game» for a row without a number", () => {
    const manualGame = async (startTime: string) => (await world.main.insert(schema.games).values({
      homeEntryId: world.sync.entries.black, awayOpponentId: world.sync.opponents.main, venueId: world.sync.venue, date: "2026-06-25", startTime, createdAt: START,
    }).returning())[0].id;

    test("the source's time is written as the sync with the link, so the next runs find the game and do not ask again", async () => {
      const gameId = await manualGame("10:00");
      const violaId = await addViola([violaRow({ id: "", date: "25.06.2026", time: "11:00" })]);
      await runOnce(world);
      const question = await onlyOpen("same_game");
      const mark = await journalMark();
      assert.deepEqual(await apply(question, { kind: "sameGame", gameId }), { ok: true });
      assert.deepEqual(await journalSince(mark), [["game_sources", "create", "sync", violaId], ["games", "update", "sync", violaId]]);
      await assertSettled();
      assert.deepEqual((await gamesOn("2026-06-25")).map((game) => [game.id, game.startTime]), [[gameId, "11:00"]]);
      assert.deepEqual(await openProposals(), []);
    });

    test("an answer that would write nothing is refused, the question stays open", async () => {
      const gameId = await manualGame("10:00");
      const violaId = await addViola([violaRow({ id: "", date: "25.06.2026", time: "11:00" })]);
      await runOnce(world);
      const question = await onlyOpen("same_game");
      await withWrite({ actor: "admin", userId: TEST_ADMIN_ID, afterCommit: () => {} }, async (writer) => {
        await writer.insert(schema.gameSources, { gameId, sourceId: violaId, externalId: null, url: null, lastSeenAt: START, createdAt: START });
        // The game is still as the question showed it, and its time is the admin's: a "yes" has nothing to write.
        await writer.recordSet(schema.games, { id: gameId }, ["startTime"]);
      }, world.main);
      const mark = await journalMark();
      const result = await apply(question, { kind: "sameGame", gameId });
      assert.ok("error" in result);
      assert.deepEqual(await journalSince(mark), []);
      assert.equal((await proposal(question.id)).status, "open");
    });
  });

  test("id_conflict: only «it is the entry the number names» ends it; an opponent is an error, nothing written", async () => {
    const odd: PageGame = { id: "9050", date: "2026-06-22", time: "10:00", home: CLUBS.black, away: { name: CLUBS.opponent.name, clubId: CLUBS.orange.clubId }, protocol: null };
    blackPage([played, shared, odd]);
    await runOnce(world);
    const question = await onlyOpen("id_conflict");
    const mark = await journalMark();
    for (const choice of [{ kind: "opponent", opponentId: world.sync.opponents.main }, { kind: "entry", entryId: world.sync.entries.black }] as const) {
      assert.ok("error" in await apply(question, choice), choice.kind);
    }
    assert.deepEqual(await journalSince(mark), []);
    assert.equal((await proposal(question.id)).status, "open");
  });

  for (const url of ["http://lff.lv/files/logo.png", "https://logos.example.net/logo.png"]) {
    test(`a logo address the connection may not use (${url}): the sync neither writes nor proposes it`, async () => {
      const [own] = await world.main.insert(schema.photos).values({ url: "/uploads/logos/izdomajums.png", createdAt: START }).returning();
      await withWrite({ actor: "admin", userId: TEST_ADMIN_ID, afterCommit: () => {} }, (writer) => writer.update(schema.opponents, { id: world.sync.opponents.other }, { logoPhotoId: own.id }), world.main);
      blackPage([{ ...played, away: { ...CLUBS.opponent, logo: url } }, shared]);
      orangePage([shared, { ...orangeOnly, home: { ...CLUBS.otherOpponent, logo: url } }]);
      await runOnce(world);
      assert.deepEqual(await world.main.select().from(schema.photos).where(eq(schema.photos.url, url)), []);
      const [main] = await world.main.select().from(schema.opponents).where(eq(schema.opponents.id, world.sync.opponents.main));
      assert.equal(main.logoPhotoId, null, "a logo the sync would set");
      assert.deepEqual((await openProposals()).filter((row) => row.kind === "logo_manual"), [], "a logo the admin set");
    });
  }

  test("a choice that cannot be stored is an error before anything is read or written", async () => {
    blackPage([played, shared], [...BLACK_ROSTER, { personId: "70020", name: "Roberts Jaunais", birthDate: "2011-09-09" }]);
    await runOnce(world);
    const question = await onlyOpen("unknown_person");
    const newPlayer = { kind: "newPlayer", name: "Roberts Jaunais", birthdate: "2011-09-09", status: "active", approximateDate: false };
    const wrong: [unknown, string][] = [
      [{ ...newPlayer, birthdate: "2011-13-45" }, CHOICE_TEXTS.birthdate], [{ ...newPlayer, birthdate: "2011-02-30" }, CHOICE_TEXTS.birthdate],
      [{ ...newPlayer, status: "boss" }, CHOICE_TEXTS.status], [{ ...newPlayer, name: "  " }, CHOICE_TEXTS.name],
      [{ ...newPlayer, approximateDate: "no" }, CHOICE_TEXTS.invalid], [{ kind: "player", playerId: 1.5 }, CHOICE_TEXTS.invalid],
      [{ kind: "player", playerId: "3" }, CHOICE_TEXTS.invalid], [{ kind: "staff", staffId: 0 }, CHOICE_TEXTS.invalid],
      [{ kind: "newStaff", name: "Jānis", status: "boss" }, CHOICE_TEXTS.status], [{ kind: "side", side: "left", playerId: null }, CHOICE_TEXTS.side],
      [{ kind: "newGame", time: "7:5" }, CHOICE_TEXTS.time], [{ kind: "newGame", venueId: -1 }, CHOICE_TEXTS.invalid],
      [{ kind: "team", externalId: "" }, CHOICE_TEXTS.invalid], [{ kind: "something" }, CHOICE_TEXTS.invalid], ["player", CHOICE_TEXTS.invalid],
    ];
    const mark = await journalMark();
    for (const [choice, error] of wrong) assert.deepEqual(await apply(question, choice as Choice), { error }, JSON.stringify(choice));
    const batch = await applyAnswers({ answers: { [question.id]: wrong[0][0] as Choice }, versions: { [question.id]: proposalVersion(question) } }, options());
    assert.deepEqual(batch, { error: CHOICE_TEXTS.birthdate, proposalId: question.id });
    assert.deepEqual(await journalSince(mark), []);
    assert.equal((await proposal(question.id)).status, "open");
    assert.deepEqual([isCalendarDate("2024-02-29"), isCalendarDate("2023-02-29"), isCalendarDate("2011-1-05")], [true, false, false]);
  });

  test("a connection turned off meanwhile gets no link: the other one's variant makes the game, only its link", async () => {
    await world.main.insert(schema.venues).values({ name: "Otrais laukums", createdAt: START });
    orangePage([{ ...shared, venue: "Otrais laukums" }, orangeOnly]);
    await runOnce(world);
    const question = await onlyOpen("new_game_variant");
    assert.equal(question.sourceId, world.sync.sources.black);
    await world.main.update(schema.sources).set({ isEnabled: false }).where(eq(schema.sources.id, world.sync.sources.orange));
    assert.deepEqual(await apply(question, { kind: "newGame", sourceId: world.sync.sources.orange }), { refused: "disabled" });
    const mark = await journalMark();
    assert.deepEqual(await apply(question, { kind: "newGame", sourceId: world.sync.sources.black }), { ok: true });
    assert.deepEqual(await journalSince(mark), [["games", "create", "sync", world.sync.sources.black], ["game_sources", "create", "sync", world.sync.sources.black]]);
  });

  test("a question answered while a run is under way is not asked again by that run", async () => {
    const stranger: PageGame = { id: "9030", date: "2026-06-21", time: "10:00", home: CLUBS.black, away: { name: "Svešie", clubId: "2999" }, protocol: null };
    blackPage([played, shared, stranger]);
    await runOnce(world);
    const question = await onlyOpen("unknown_opponent");
    world.harness.clock += HOUR;
    const checkpoint = world.harness.deps.checkpoint;
    let answered = false;
    world.harness.deps.checkpoint = async (point) => {
      // The run has read everything and decided; the admin answers before it stores its questions.
      if (!answered && point.startsWith("write:")) {
        answered = true;
        assert.deepEqual(await apply(await proposal(question.id), { kind: "newOpponent" }), { ok: true });
      }
      await checkpoint(point);
    };
    await runOnce(world);
    world.harness.deps.checkpoint = checkpoint;
    assert.ok(answered);
    assert.deepEqual((await proposalRows(world.main)).filter((row) => row.kind === "unknown_opponent").map((row) => row.status), ["applied"]);
    await assertSettled();
    assert.equal((await gamesOn(stranger.date)).length, 1);
  });

  test("taking one connection's protocol keeps its line-up rows without a person: they are asked at once and stay asked", async () => {
    await runOnce(world);
    const [derby] = await gamesOn(shared.date);
    world.harness.clock = START + 6 * DAY;
    const blackView: PageGame = { ...shared, protocol: "/speles/game-9002-b/" };
    const orangeView: PageGame = { ...shared, protocol: "/speles/game-9002-o/" };
    blackPage([played, blackView]);
    orangePage([orangeView, orangeOnly]);
    const report: PageReport = { home: [{ number: 1, name: "Gatis Nezināmais", goalkeeper: true }, { number: 9, name: PEOPLE.striker.name }], away: [] };
    setProtocol(world, blackView, [{ side: "home", kind: "goal", minute: 10, player: striker }], undefined, report);
    setProtocol(world, orangeView, [{ side: "home", kind: "goal", minute: 10, player: midfielder }]);
    await runOnce(world);
    const black = (await openProposals()).find((row) => row.kind === "sources_disagree" && row.subjectKey === `game:${derby.id}|protocol` && row.sourceId === world.sync.sources.black)!;
    assert.deepEqual(await apply(black), { ok: true });
    const asked = await onlyOpen("unknown_person");
    assert.match(asked.subjectKey, /\|lineup\|/);
    await assertSettled();
    assert.deepEqual((await openProposals()).map((row) => [row.id, row.kind]), [[asked.id, "unknown_person"]]);
    assert.deepEqual(await apply(await proposal(asked.id), { kind: "player", playerId: world.sync.players.midfielder }), { ok: true });
    const lineups = await world.main.select().from(schema.gameLineups).where(eq(schema.gameLineups.gameId, derby.id));
    assert.deepEqual(lineups.map((row) => [row.playerId, row.number, row.isGoalkeeper]).sort(),
      [[world.sync.players.striker, 9, false], [world.sync.players.midfielder, 1, true]].sort());
    await assertSettled();
    assert.deepEqual(await openProposals(), []);
  });

  test("a taken protocol whose questions did not come with it (a row stored before they did): the next run asks them", async () => {
    await runOnce(world);
    const [derby] = await gamesOn(shared.date);
    world.harness.clock = START + 6 * DAY;
    const blackView: PageGame = { ...shared, protocol: "/speles/game-9002-b/" };
    const orangeView: PageGame = { ...shared, protocol: "/speles/game-9002-o/" };
    blackPage([played, blackView]);
    orangePage([orangeView, orangeOnly]);
    const report: PageReport = { home: [{ number: 1, name: "Gatis Nezināmais", goalkeeper: true }, { number: 9, name: PEOPLE.striker.name }], away: [] };
    setProtocol(world, blackView, [{ side: "home", kind: "goal", minute: 10, player: striker }], undefined, report);
    setProtocol(world, orangeView, [{ side: "home", kind: "goal", minute: 10, player: midfielder }]);
    await runOnce(world);
    const black = (await openProposals()).find((row) => row.kind === "sources_disagree" && row.subjectKey === `game:${derby.id}|protocol` && row.sourceId === world.sync.sources.black)!;
    const after = JSON.parse(black.afterJson!);
    delete after.value.questions;
    const [older] = await world.main.update(schema.syncProposals).set({ afterJson: JSON.stringify(after) }).where(eq(schema.syncProposals.id, black.id)).returning();
    assert.deepEqual(await apply(older), { ok: true });
    assert.deepEqual((await openProposals()).filter((row) => row.kind === "unknown_person"), []);
    // The waiting row is not silently lost: its protocol is ordered to be read again, whatever the game's age.
    assert.deepEqual(JSON.parse((await onlyOpen("reread")).afterJson!).confirm, true);
    await nextRun();
    assert.match((await onlyOpen("unknown_person")).subjectKey, /\|lineup\|/);
  });

  describe("records the answer would point at the wrong owner", () => {
    const stranger: PageGame = { id: "9030", date: "2026-06-21", time: "10:00", home: CLUBS.black, away: { name: "Svešie", clubId: "2999" }, protocol: null };

    test("an entry of another championship is refused; the source's number is unique within the championship only", async () => {
      blackPage([played, shared, stranger]);
      await runOnce(world);
      const question = await onlyOpen("unknown_opponent");
      const [elsewhere] = await world.main.insert(schema.championships).values({ seasonId: (await world.main.select().from(schema.championships))[0].seasonId, name: "Cita līga", createdAt: START }).returning();
      const [other] = await world.main.insert(schema.entries).values({ championshipId: elsewhere.id, name: "Cits pieteikums", createdAt: START }).returning();
      const mark = await journalMark();
      assert.ok("error" in await apply(question, { kind: "entry", entryId: other.id }));
      const [blackNumber] = await world.main.insert(schema.entryAliases).values({ ownerId: world.sync.entries.black, kind: "external_id", sourceType: "lff", value: "2999", createdAt: START }).returning();
      assert.ok("error" in await apply(question, { kind: "entry", entryId: world.sync.entries.orange }), "another entry of this championship has the number");
      assert.deepEqual(await journalSince(mark), []);
      // The same club number on an entry of another championship (last season's, say) does not stop it.
      await world.main.delete(schema.entryAliases).where(eq(schema.entryAliases.id, blackNumber.id));
      await world.main.insert(schema.entryAliases).values({ ownerId: other.id, kind: "external_id", sourceType: "lff", value: "2999", createdAt: START });
      assert.deepEqual(await apply(question, { kind: "entry", entryId: world.sync.entries.orange }), { ok: true });
      const numbers = await world.main.select().from(schema.entryAliases).where(and(eq(schema.entryAliases.kind, "external_id"), eq(schema.entryAliases.value, "2999")));
      assert.deepEqual(numbers.map((row) => row.ownerId).sort(), [world.sync.entries.orange, other.id].sort());
    });

    test("«no, a new game» when a game of that date and sides appeared meanwhile: outdated, nothing created", async () => {
      const noVenue: PageGame = { id: "9010", date: "2026-06-20", time: "10:00", home: CLUBS.black, away: CLUBS.opponent, venue: null, protocol: null };
      blackPage([played, shared, noVenue]);
      await runOnce(world);
      const question = await onlyOpen("no_venue");
      await world.main.insert(schema.games).values({ homeOpponentId: world.sync.opponents.main, awayEntryId: world.sync.entries.black, venueId: world.sync.venue, date: noVenue.date, startTime: "18:00", createdAt: START });
      const result = await apply(question, { kind: "newGame", venueId: world.sync.venue });
      assert.ok("stale" in result && result.stale.current?.status === "outdated");
      assert.equal((await gamesOn(noVenue.date)).length, 1);
    });
  });

  test("«Saglabāt» with an answer whose game the admin edited: nothing of the batch is written, that one is marked outdated", async () => {
    const stranger = { name: "Pēteris Kalniņš" };
    setProtocol(world, played, goalsOf(stranger, striker));
    await runOnce(world);
    const [derby] = await gamesOn(shared.date);
    await adminEdit(schema.games, derby.id, { startTime: "13:00" });
    await nextRun();
    const who = await onlyOpen("unknown_person");
    const time = await onlyOpen("manual_differs");
    await adminEdit(schema.games, derby.id, { startTime: "14:00" });
    const mark = await journalMark();
    const result = await applyAnswers({
      answers: { [who.id]: { kind: "player", playerId: world.sync.players.midfielder }, [time.id]: undefined as unknown as Choice },
      versions: { [who.id]: proposalVersion(who), [time.id]: proposalVersion(time) },
    }, options());
    assert.ok("stale" in result);
    assert.deepEqual(result.stale.current.map((view) => [view.id, view.status]), [[time.id, "outdated"]]);
    assert.deepEqual(await journalSince(mark), [], "the outdated mark is no data change");
    assert.deepEqual([(await proposal(who.id)).status, (await proposal(time.id)).status], ["open", "outdated"]);
  });
});

describe("an answer to a question the source has since taken back", () => {
  test("«take Black's time» after Black went back to the stored one: refused, the time stays", async () => {
    await runOnce(world);
    const at = async (black: string, orange: string) => {
      blackPage([played, { ...shared, time: black }]);
      orangePage([{ ...shared, time: orange }, orangeOnly]);
      await nextRun();
    };
    await at("13:00", "14:00");
    const black = (await openProposals()).find((row) => row.kind === "sources_disagree" && row.sourceId === world.sync.sources.black)!;
    await at("11:00", "14:00");
    const result = await apply(black);
    assert.ok("stale" in result);
    assert.equal((await proposal(black.id)).status, "outdated");
    assert.equal((await gamesOn(shared.date))[0].startTime, "11:00");
    assert.deepEqual((await openProposals()).map((row) => [row.sourceId, row.kind]), [[world.sync.sources.orange, "sources_disagree"]]);
  });

  const later: PageGame = { id: "9040", date: "2026-05-30", time: "10:00", home: CLUBS.black, away: CLUBS.opponent, score: [3, 1], protocol: null };
  const askSameGame = async () => {
    const [row] = await world.main.insert(schema.games).values({
      homeEntryId: world.sync.entries.black, awayOpponentId: world.sync.opponents.main, venueId: world.sync.venue, date: later.date, startTime: "10:00", createdAt: START,
    }).returning();
    blackPage([played, shared, later]);
    await runOnce(world);
    return { gameId: row.id, question: await onlyOpen("same_game") };
  };
  const links = async (gameId: number) => world.main.select().from(schema.gameSources).where(eq(schema.gameSources.gameId, gameId));
  const moves: [string, Partial<typeof schema.games.$inferInsert>][] = [["date", { date: "2026-07-30" }], ["time", { startTime: "18:00" }]];
  for (const [what, change] of moves) {
    test(`«yes, this game» after the game's ${what} changed: refused, no link`, async () => {
      const { gameId, question } = await askSameGame();
      await adminEdit(schema.games, gameId, change);
      const result = await apply(question, { kind: "sameGame", gameId });
      assert.ok("stale" in result);
      assert.equal((await proposal(question.id)).status, "outdated");
      assert.deepEqual(await links(gameId), []);
    });
  }

  test("a question stored before the sides were kept is still checked by date, time and venue; the sides when kept", async () => {
    const { gameId, question } = await askSameGame();
    const before = JSON.parse(question.beforeJson!);
    assert.deepEqual([before.candidates[0].home, before.candidates[0].away], [{ kind: "entry", entryId: world.sync.entries.black }, { kind: "opponent", opponentId: world.sync.opponents.main }]);
    delete before.candidates[0].home;
    delete before.candidates[0].away;
    const [older] = await world.main.update(schema.syncProposals).set({ beforeJson: JSON.stringify(before) }).where(eq(schema.syncProposals.id, question.id)).returning();
    assert.deepEqual(await apply(older, { kind: "sameGame", gameId }), { ok: true });
    assert.equal((await links(gameId)).length, 1);
  });

  test("«yes, this game» after its sides changed: refused", async () => {
    const { gameId, question } = await askSameGame();
    await adminEdit(schema.games, gameId, { awayOpponentId: null, awayEntryId: world.sync.entries.orange });
    assert.ok("stale" in await apply(question, { kind: "sameGame", gameId }));
    assert.deepEqual(await links(gameId), []);
  });
});

describe("an accepted protocol keeps the rows waiting for their person", () => {
  const report = (names: string[]): PageReport => ({ home: names.map((name, index) => ({ number: index + 9, name })), away: [] });
  const changed = async (names: string[], referees: string[]) => {
    world.harness.clock = START + 20 * DAY;
    setProtocol(world, played, goalsOf(striker, striker), referees, report(names));
    await runOnce(world);
  };
  const lineups = async () => (await world.main.select().from(schema.gameLineups)
    .where(eq(schema.gameLineups.gameId, (await gamesOn(played.date))[0].id))).map((row) => [row.playerId, row.number]);
  const openKinds = async () => (await openProposals()).map((row) => row.kind).sort();

  test("apply asks about the unknown player at once; the answer creates the line-up row, though the protocol is not read again", async () => {
    await runOnce(world);
    // The score changes, so the protocol page is read long after the window.
    await adminEdit(schema.games, (await gamesOn(played.date))[0].id, { homeScore: 3 });
    await changed(["Gatis Nezināmais"], ["Cits Tiesnesis"]);
    const card = await onlyOpen("protocol_changed");
    assert.deepEqual(await apply(card), { ok: true });
    const asked = await onlyOpen("unknown_person");
    assert.deepEqual(await apply(asked, { kind: "player", playerId: world.sync.players.midfielder }), { ok: true });
    assert.deepEqual(await lineups(), [[world.sync.players.midfielder, 9]]);
  });

  test("a waiting row the new protocol no longer has: its question closes as outdated on apply, not before", async () => {
    setProtocol(world, played, goalsOf(striker, striker), undefined, report(["Gatis Nezināmais"]));
    await runOnce(world);
    const asked = await onlyOpen("unknown_person");
    world.harness.clock += HOUR;
    setProtocol(world, played, goalsOf(striker, striker));
    await runOnce(world);
    assert.deepEqual(await openKinds(), ["protocol_changed", "unknown_person"], "the only waiting row is not dropped by itself");
    assert.deepEqual(await apply(await onlyOpen("protocol_changed")), { ok: true });
    assert.equal((await proposal(asked.id)).status, "outdated");
    assert.deepEqual(await openProposals(), []);
  });

  const older = async (change: (after: { questions?: unknown; deferred: unknown[] }) => void) => {
    await runOnce(world);
    await adminEdit(schema.games, (await gamesOn(played.date))[0].id, { homeScore: 3 });
    await changed(["Gatis Nezināmais"], ["Cits Tiesnesis"]);
    const card = await onlyOpen("protocol_changed");
    const after = JSON.parse(card.afterJson!);
    delete after.questions;
    change(after);
    const [row] = await world.main.update(schema.syncProposals).set({ afterJson: JSON.stringify(after) }).where(eq(schema.syncProposals.id, card.id)).returning();
    return row;
  };

  test("an older card without questions and with waiting rows: outdated, nothing written, the protocol is read again and proposed anew", async () => {
    const card = await older(() => {});
    const mark = await journalMark();
    assert.ok("stale" in await apply(card));
    assert.equal((await proposal(card.id)).status, "outdated");
    assert.deepEqual(await journalSince(mark), []);
    const order = await onlyOpen("reread");
    assert.equal(order.gameId, card.gameId);
    // Older than the 14 days of protocols read by themselves, with the same score as stored: only the order reads it.
    await adminEdit(schema.games, card.gameId!, { homeScore: 2 });
    await nextRun();
    assert.equal((await proposal(order.id)).status, "applied");
    const anew = await onlyOpen("protocol_changed");
    assert.equal(JSON.parse(anew.afterJson!).questions.length, 1);
    assert.deepEqual(await lineups(), []);
    assert.deepEqual(await apply(anew), { ok: true });
    assert.equal((await onlyOpen("unknown_person")).gameId, card.gameId);
  });

  const rejectedCopy = async (row: Row) => {
    const { id: _id, ...values } = row;
    void _id;
    await world.main.insert(schema.syncProposals).values({ ...values, status: "rejected", resolvedAt: START });
  };
  const accepted = async () => {
    await runOnce(world);
    await adminEdit(schema.games, (await gamesOn(played.date))[0].id, { homeScore: 3 });
    await changed(["Gatis Nezināmais"], ["Cits Tiesnesis"]);
    return onlyOpen("protocol_changed");
  };

  test("a question rejected before stays out; an open one of the same row is refreshed even so", async () => {
    setProtocol(world, played, goalsOf(striker, striker), undefined, report(["Gatis Nezināmais"]));
    await runOnce(world);
    const open = await onlyOpen("unknown_person");
    await rejectedCopy(open);
    await adminEdit(schema.games, (await gamesOn(played.date))[0].id, { homeScore: 3 });
    await changed(["Gatis Nezināmais"], ["Cits Tiesnesis"]);
    assert.deepEqual(await apply(await onlyOpen("protocol_changed")), { ok: true });
    const asked = await onlyOpen("unknown_person");
    assert.equal(asked.id, open.id);
    assert.notEqual(asked.beforeJson, open.beforeJson);
  });

  test("a question asked by accepting and rejected before the next load does not come back", async () => {
    assert.deepEqual(await apply(await accepted()), { ok: true });
    const asked = await onlyOpen("unknown_person");
    assert.deepEqual(await reject(asked), { ok: true });
    // A score unlike the source's: the next load reads this old game's protocol and asks its questions in full.
    await adminEdit(schema.games, asked.gameId!, { homeScore: 4 });
    await nextRun();
    assert.deepEqual((await openProposals()).filter((row) => row.kind === "unknown_person"), []);
  });

  test("an older card without questions and without waiting rows is applied", async () => {
    const card = await older((after) => { after.deferred = []; });
    assert.deepEqual(await apply(card), { ok: true });
  });
});

describe("answers that could not be given", () => {
  test("an older card offering an empty score: refused as outdated, the game untouched", async () => {
    await runOnce(world);
    world.harness.clock = START + 6 * DAY;
    blackPage([played, { ...shared, score: [2, 0] }]);
    orangePage([{ ...shared, score: [2, 1] }, orangeOnly]);
    await runOnce(world);
    const card = (await openProposals()).find((row) => row.kind === "sources_disagree" && row.sourceId === world.sync.sources.black)!;
    const [older] = await world.main.update(schema.syncProposals).set({ afterJson: JSON.stringify({ value: null, values: [] }) })
      .where(eq(schema.syncProposals.id, card.id)).returning();
    const mark = await journalMark();
    assert.ok("stale" in await apply(older));
    assert.equal((await proposal(card.id)).status, "outdated");
    assert.deepEqual(await journalSince(mark), []);
  });

  test("a new game without a time and without a venue: both asked and both written as the admin's", async () => {
    const bare: PageGame = { id: "9012", date: "2026-06-23", time: null, venue: null, home: CLUBS.black, away: CLUBS.opponent, protocol: null };
    blackPage([played, shared, bare]);
    await runOnce(world);
    const question = await onlyOpen("no_time");
    const mark = await journalMark();
    assert.deepEqual(await apply(question, { kind: "newGame", time: "15:30" }), { error: "Norādiet, kur notiek spēle." });
    assert.deepEqual(await apply(question, { kind: "newGame", venueId: world.sync.venue }), { error: "Norādiet spēles laiku." });
    assert.deepEqual(await journalSince(mark), []);
    assert.deepEqual(await apply(question, { kind: "newGame", time: "15:30", venueId: world.sync.venue }), { ok: true });
    assert.deepEqual((await gamesOn(bare.date)).map((game) => [game.startTime, game.venueId]), [["15:30", world.sync.venue]]);
    const marked = (await auditRows(world.main)).filter((row) => row.actor === "admin").at(-1)!;
    assert.deepEqual(JSON.parse(marked.afterJson!), { start_time: "15:30", venue_id: world.sync.venue });
    await assertSettled();
  });
});

describe("one game gone from two connections", () => {
  let gameId: number;
  let black: Row;
  let orange: Row;
  beforeEach(async () => {
    await runOnce(world);
    [{ id: gameId }] = await gamesOn(shared.date);
    blackPage([played]);
    orangePage([orangeOnly]);
    await nextRun();
    const rows = (await openProposals()).filter((row) => row.kind === "game_missing");
    black = rows.find((row) => row.sourceId === world.sync.sources.black)!;
    orange = rows.find((row) => row.sourceId === world.sync.sources.orange)!;
  });
  const linked = async () => (await world.main.select().from(schema.gameSources).where(eq(schema.gameSources.gameId, gameId))).map((link) => link.sourceId);

  test("removing one link leaves the other question open; the next runs do not bring the removed one back", async () => {
    assert.deepEqual(await apply(black, { kind: "unlinkGame" }), { ok: true });
    assert.deepEqual(await linked(), [world.sync.sources.orange]);
    assert.equal((await proposal(orange.id)).status, "open");
    await assertSettled();
    assert.deepEqual((await openProposals()).map((row) => [row.id, row.kind]), [[orange.id, "game_missing"]]);
    assert.deepEqual(await apply(await proposal(orange.id), { kind: "unlinkGame" }), { ok: true });
    assert.deepEqual(await linked(), []);
  });

  test("cancelling the game closes both", async () => {
    assert.deepEqual(await apply(black, { kind: "cancelGame" }), { ok: true });
    assert.equal((await proposal(orange.id)).status, "outdated");
    assert.deepEqual(await openProposals(), []);
  });
});

describe("«which side?» of an own goal, with the choices the form builds", () => {
  for (const counted of ["home", "away"] as const) {
    test(`counted for ${counted === "home" ? "our" : "the other"} side`, async () => {
      setProtocol(world, played, [...goalsOf(striker, striker), { side: "home", kind: "missedPenalty", minute: 77, player: { name: "Bez Puses" } }]);
      await runOnce(world);
      const [first] = await gamesOn(played.date);
      const stored = await onlyOpen("side_unknown");
      // No page gives an own goal without a side, so the stored question is made one.
      const after = JSON.parse(stored.afterJson!);
      after.content.kind = "own_goal";
      after.deferred.row.kind = "own_goal";
      const [question] = await world.main.update(schema.syncProposals).set({ afterJson: JSON.stringify(after) }).where(eq(schema.syncProposals.id, stored.id)).returning();
      // Black is at home: the players the screen read for the sides of the game.
      const players = [{ id: world.sync.players.striker, name: PEOPLE.striker.name }];
      const [card] = buildCards([viewOf(question)], QUESTION_KINDS, {
        connectionNames: {}, connectionInfo: {}, gameLabels: {}, venueNames: {}, personCandidates: {}, sidePlayers: { [first.id]: { home: players, away: null } },
      });
      assert.ok(card.input.type === "side");
      assert.equal(card.input.ownGoal, true);
      // An own goal counted for the visitors was scored by our (home) player, and the other way round.
      const offered = card.input[counted];
      assert.deepEqual(offered?.map((player) => player.id) ?? null, counted === "away" ? [world.sync.players.striker] : null);
      const draft = { kind: "side" as const, side: counted, playerId: offered?.[0]?.id ?? null };
      assert.equal(cardReady(card, draft, null), true);
      assert.deepEqual(await apply(question, draft as Choice), { ok: true });
      const [goal] = (await world.main.select().from(schema.gameEvents).where(eq(schema.gameEvents.gameId, first.id))).filter((event) => event.kind === "own_goal");
      assert.deepEqual([goal.side, goal.playerId], [counted, counted === "away" ? world.sync.players.striker : null]);
    });
  }
});
