import assert from "node:assert/strict";
import { before, describe, test } from "node:test";

import { asc, eq } from "drizzle-orm";

import * as schema from "@/db/schema";
import { createMapFetcher, type MapPage } from "@/lib/sync/fetch";
import { runSync } from "@/lib/sync/pipeline";
import { applyProposal, rejectProposal, viewOf } from "@/lib/sync/proposals/answer";
import { turnSides, turnSubjectKey } from "@/lib/sync/proposals/swap-sides";
import { whoGameKey } from "@/lib/sync/keys";
import { questionHash, type RowContent } from "@/lib/sync/solve/protocol";
import { createHarness, type Harness } from "@/lib/sync/run/run-test-support";
import { startSyncRun } from "@/lib/sync/run/start";
import { withWrite } from "@/lib/write/audit-write";

import { insertDataset } from "../../../../../test/dataset";
import { applySchema, db, TEST_ADMIN_ID, insertTestAdmin } from "../../../../../test/db";
import { BLACK_TEAM_URL, CID, CLUBS, insertSyncData, PEOPLE, type SyncData } from "../../../../../test/sync-database";
import { lffProtocolPage, lffTeamPage, type PageGame } from "../../../../../test/sync-pages";
import { dumpData, proposalRows, runRows } from "../../../../../test/sync-run";
import { sidesVersion, swapGameSides } from "./game-writes";

// «Samainīt saimniekus un viesus» between real runs of the sync: after the turn the same source pages change nothing
// and ask nothing again, because the answers and the rejected value were turned with the game. Names are invented.

const HOUR = 60 * 60 * 1000;
const afterCommit = () => {};
const by = { userId: TEST_ADMIN_ID, afterCommit };
const date = new Date(Date.now() - 3 * 24 * HOUR).toISOString().slice(0, 10);
const COACH = "Andris Trenerītis";
const played: PageGame = { id: "9301", date, time: "10:00", home: CLUBS.black, away: CLUBS.opponent, score: [2, 1], protocol: "/speles/game-9301/" };

const pages: Record<string, MapPage> = {};
let sync: SyncData;
let harness: Harness;
let gameId: number;

function setPages() {
  const roster = [PEOPLE.striker, PEOPLE.midfielder].map((person) => ({ personId: person.lffId, name: person.name, birthDate: person.birthdate }));
  pages[BLACK_TEAM_URL] = lffTeamPage({ cid: CID, club: CLUBS.black, games: [played], roster });
  pages[`https://lff.lv${played.protocol}`] = lffProtocolPage({
    cid: CID, date: played.date, time: "10:00", home: CLUBS.black, away: CLUBS.opponent, score: [2, 1],
    events: [
      { side: "home", kind: "goal", minute: 10, player: { name: PEOPLE.striker.name, id: PEOPLE.striker.lffId } },
      { side: "home", kind: "goal", minute: 20, player: { name: "Nezināms Pirmais" } },
      { side: "away", kind: "goal", minute: 60, player: { name: "Viesis Vārtnieks" } },
    ],
    report: {
      home: [{ number: 1, name: PEOPLE.midfielder.name, goalkeeper: true }, { number: 7, name: "Nezināms Otrais" }, { number: 9, name: PEOPLE.striker.name }],
      away: [{ number: 5, name: "Viesis Vārtnieks", goalkeeper: true }],
      homeCoach: COACH, awayCoach: "Viesu Treneris",
    },
  });
}

async function run() {
  harness.clock = Math.max(harness.clock + 2 * HOUR, Date.now() + 1000);
  let later: (() => Promise<void>) | undefined;
  await startSyncRun({ kind: "all" }, null, harness.deps, runSync, (callback) => { later = callback; });
  await later?.();
  const last = (await runRows(db)).slice(-2);
  assert.deepEqual(last.map((row) => row.status), ["success", "success"], JSON.stringify(last.map((row) => row.errorText)));
  return last;
}

const game = async () => (await db.select().from(schema.games).where(eq(schema.games.id, gameId)))[0];
const openQuestions = async () => (await proposalRows(db)).filter((row) => row.status === "open");
const states = async () => (await proposalRows(db)).map((row) => [row.id, row.kind, row.status]);
const events = async () => (await db.select().from(schema.gameEvents).where(eq(schema.gameEvents.gameId, gameId)).orderBy(asc(schema.gameEvents.sequence)))
  .map((row) => [row.side, row.playerId, row.playerName, row.minute]);

async function answer(subject: RegExp, playerId: number) {
  const row = (await openQuestions()).find((candidate) => subject.test(candidate.subjectKey))!;
  const result = await applyProposal({ proposalId: row.id, version: viewOf(row).version, choice: { kind: "player", playerId } }, { userId: TEST_ADMIN_ID, afterCommit, db, now: () => Date.now() });
  assert.deepEqual(result, { ok: true });
}

before(async () => {
  await applySchema();
  await insertTestAdmin();
  const data = await insertDataset(db);
  sync = await insertSyncData(db, data);
  // One connection is enough here.
  await db.update(schema.sources).set({ isEnabled: false }).where(eq(schema.sources.id, sync.sources.orange));
  harness = createHarness(db);
  harness.clock = Date.now();
  harness.deps.fetcher = createMapFetcher(pages);
  setPages();
});

describe("swapping home and away of a game from a source", () => {
  test("the run after it changes nothing, asks nothing again and offers no rejected value", async () => {
    await run();
    gameId = (await db.select().from(schema.gameSources))[0].gameId;
    // One "who is it?" answered, one left open; a score the admin typed, the source's own one rejected.
    await answer(/\|event\|/, sync.players.orangePlayer);
    await withWrite({ actor: "admin", userId: TEST_ADMIN_ID, afterCommit }, (writer) => writer.update(schema.games, { id: gameId }, { homeScore: 3 }), db);
    await run();
    const offered = (await openQuestions()).find((row) => row.subjectKey === `game:${gameId}|score`)!;
    assert.ok(offered, "the source's score is only offered");
    assert.deepEqual(await rejectProposal({ proposalId: offered.id, version: viewOf(offered).version }, { userId: TEST_ADMIN_ID, afterCommit, db, now: () => Date.now() }), { ok: true });
    await run();
    const before = { events: await events(), states: await states() };

    const result = await swapGameSides(gameId, sidesVersion(await game()), by);
    assert.ok("ok" in result, JSON.stringify(result));
    const turned = await game();
    assert.deepEqual([turned.homeOpponentId, turned.awayEntryId, turned.homeScore, turned.awayScore], [sync.opponents.main, sync.entries.black, 1, 3]);
    assert.deepEqual(await events(), before.events.map(([side, ...rest]) => [side === "home" ? "away" : "home", ...rest]));
    assert.deepEqual((await db.select().from(schema.gameLineups)).filter((row) => row.gameId === gameId).map((row) => row.side), ["away", "away"]);

    const stored = await dumpData(db);
    const runs = await run();
    assert.deepEqual(await dumpData(db), stored, "no club table and no journal row changed");
    assert.deepEqual(await states(), before.states, "no question or suggestion appeared, closed or came back");
    assert.deepEqual(runs.map((row) => [row.addedCount, row.autoChangedCount, row.proposalsCount]), [[0, 0, 0], [0, 0, 0]]);
  });

  test("the question left open is answered after the turn onto the new side, and the next run keeps it", async () => {
    await answer(/\|lineup\|main\|away\|/, sync.players.orangePlayer);
    const lineups = (await db.select().from(schema.gameLineups)).filter((row) => row.gameId === gameId);
    assert.deepEqual(lineups.map((row) => row.side), ["away", "away", "away"]);
    const stored = await dumpData(db);
    await run();
    assert.deepEqual(await dumpData(db), stored);
    assert.deepEqual(await openQuestions(), []);
  });

  test("turning back gives the first protocol; a screen of the old state is refused", async () => {
    const stale = sidesVersion(await game());
    assert.ok("ok" in await swapGameSides(gameId, stale, by));
    const again = await swapGameSides(gameId, stale, by);
    assert.ok("error" in again && /pa šo laiku ir mainīta/.test(again.error));
    const stored = await dumpData(db);
    await run();
    assert.deepEqual(await dumpData(db), stored);
    assert.deepEqual(await openQuestions(), []);
  });
});

describe("what a swap turns", () => {
  test("a staff member standing on both sides trades roles instead; referees stay", async () => {
    const at = Date.UTC(2026, 0, 1);
    const [manual] = await db.insert(schema.games).values({
      homeEntryId: sync.entries.black, awayEntryId: sync.entries.orange, venueId: sync.venue, date: "2026-03-01", startTime: "10:00", createdAt: at,
    }).returning();
    const [coach] = await db.select().from(schema.staff);
    await db.insert(schema.gameStaff).values([
      { gameId: manual.id, side: "home", staffId: coach.id, roleText: "Galvenais treneris", createdAt: at },
      { gameId: manual.id, side: "away", staffId: coach.id, roleText: "Asistents", createdAt: at },
    ]);
    await db.insert(schema.gameReferees).values({ gameId: manual.id, name: "Gunārs Spriedums", roleText: "Galvenais tiesnesis", createdAt: at });
    const referees = await db.select().from(schema.gameReferees).where(eq(schema.gameReferees.gameId, manual.id));
    assert.ok("ok" in await swapGameSides(manual.id, sidesVersion(manual), by));
    const rows = await db.select().from(schema.gameStaff).where(eq(schema.gameStaff.gameId, manual.id)).orderBy(asc(schema.gameStaff.id));
    assert.deepEqual(rows.map((row) => [row.side, row.roleText]), [["home", "Asistents"], ["away", "Galvenais treneris"]]);
    assert.deepEqual(await db.select().from(schema.gameReferees).where(eq(schema.gameReferees.gameId, manual.id)), referees);
  });

  test("stored values: scores, answers, rows and the keys of the questions", () => {
    assert.deepEqual(turnSides({ value: { home: 2, away: 0 }, answer: { personId: 4, side: "home" }, rows: { events: [{ side: "away" }] } }),
      { value: { home: 0, away: 2 }, answer: { personId: 4, side: "away" }, rows: { events: [{ side: "home" }] } });
    const content: RowContent = { rowKind: "lineup", role: "main", side: "home", name: "Nezināms", number: 7 };
    const key = whoGameKey(5, { rowKind: "lineup", role: "main", side: "home", hash: questionHash(content), n: 1 });
    const awayContent = { ...content, side: "away" as const };
    assert.equal(turnSubjectKey(key, turnSides({ content })), whoGameKey(5, { rowKind: "lineup", role: "main", side: "away", hash: questionHash(awayContent), n: 1 }));
    // A question inside a protocol proposal keeps pointing at its row.
    const question = turnSides({ occurrence: { rowKind: "lineup", role: "main", side: "home", hash: questionHash(content), n: 0 }, content });
    assert.deepEqual(question, { occurrence: { rowKind: "lineup", role: "main", side: "away", hash: questionHash(awayContent), n: 0 }, content: awayContent });
    assert.equal(turnSubjectKey("side:game:5|abc|0", {}), "side:game:5|abc|0");
  });
});
