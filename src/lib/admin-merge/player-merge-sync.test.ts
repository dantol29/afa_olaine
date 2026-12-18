import assert from "node:assert/strict";
import { before, describe, test } from "node:test";

import { and, eq } from "drizzle-orm";

import * as schema from "@/db/schema";
import { mergePlayers, planPlayerMerge } from "@/app/admin/(protected)/speletaji/player-merge-writes";
import { createMapFetcher, type MapPage } from "@/lib/sync/fetch";
import { runSync } from "@/lib/sync/pipeline";
import { applyProposal } from "@/lib/sync/proposals/answer";
import { proposalVersion } from "@/lib/sync/proposals/version";
import { createHarness, type Harness } from "@/lib/sync/run/run-test-support";
import { startSyncRun } from "@/lib/sync/run/start";
import { withWrite } from "@/lib/write/audit-write";
import { insertDataset } from "../../../test/dataset";
import { applySchema, db, TEST_ADMIN_ID, insertTestAdmin } from "../../../test/db";
import { formData } from "../../../test/form";
import { BLACK_TEAM_URL, CID, CLUBS, insertSyncData, ORANGE_TEAM_URL, PEOPLE, type SyncData } from "../../../test/sync-database";
import { lffProtocolPage, lffTeamPage, type PageEvent, type PageGame } from "../../../test/sync-pages";
import { dumpData, proposalRows, protocolUrl, runRows } from "../../../test/sync-run";

// "Apvienot spēlētājus" between real runs of the sync, on the site's own database (the merge writes through it). The
// usual case: a duplicate of a player was made by hand (date approximate, own entry roster row with a number) and
// the admin named it as the scorer of a goal the source wrote without a number. Merging it into the player the source
// knows by number: the goal and the answer move to that player; the next run on the same pages writes nothing and asks
// nothing; the protocol is still the sync's (a new version from the source replaces it), and a repeat run changes
// nothing. The clock is real time: the merge closes questions at the real time. Every name is invented.

const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;
const afterCommit = () => {};
const by = { userId: TEST_ADMIN_ID, afterCommit };
const rigaDate = (time: number) => new Date(time).toLocaleDateString("sv-SE", { timeZone: "Europe/Riga" });

/** Played yesterday morning: inside the 48-hour window, so a new protocol version replaces the stored one. */
const played: PageGame = {
  id: "9201", date: rigaDate(Date.now() - DAY), time: "10:00", home: CLUBS.black, away: CLUBS.opponent, score: [2, 1], protocol: "/speles/game-9201/",
};
const orangeGame: PageGame = { id: "9202", date: rigaDate(Date.now() + 14 * DAY), time: "12:00", home: CLUBS.otherOpponent, away: CLUBS.orange, protocol: null };
const unnamed = { name: "Izdomāts Dublis" };
const goals: PageEvent[] = [
  { side: "home", kind: "goal", minute: 20, player: unnamed },
  { side: "home", kind: "goal", minute: 30, player: { name: PEOPLE.striker.name, id: PEOPLE.striker.lffId } },
  { side: "away", kind: "goal", minute: 60, player: { name: "Viesis Vārtnieks" } },
];
const rosterRow = (person: { name: string; lffId: string; birthdate: string }) => ({ personId: person.lffId, name: person.name, birthDate: person.birthdate });

let sync: SyncData;
let harness: Harness;
const pages: Record<string, MapPage> = {};
/** The duplicate (B) and the player the source knows (A). */
let duplicate: number;
let kept: number;

function setPages(events: PageEvent[]) {
  pages[BLACK_TEAM_URL] = lffTeamPage({ cid: CID, club: CLUBS.black, games: [played], roster: [rosterRow(PEOPLE.striker), rosterRow(PEOPLE.midfielder)] });
  pages[ORANGE_TEAM_URL] = lffTeamPage({ cid: CID, club: CLUBS.orange, games: [orangeGame], roster: [rosterRow(PEOPLE.orangePlayer)] });
  pages[protocolUrl(played.protocol!)] = lffProtocolPage({ cid: CID, date: played.date, time: played.time!, home: played.home, away: played.away, score: played.score!, events });
}

async function runOnce() {
  let later: (() => Promise<void>) | undefined;
  const answer = await startSyncRun({ kind: "all" }, null, harness.deps, runSync, (callback) => {
    later = callback;
  });
  assert.ok("runId" in answer, JSON.stringify(answer));
  await later!();
}

/** The next run starts an hour after now (after the merge's real-time close of questions). */
async function nextRun() {
  harness.clock = Math.max(harness.clock, Date.now()) + HOUR;
  await runOnce();
}

const lastRunsSucceeded = async (count: number) => {
  const runs = await runRows(db);
  assert.deepEqual(runs.slice(-count).map((row) => [row.status, row.errorText]), Array(count).fill(["success", null]));
};
const openProposals = async () => (await proposalRows(db)).filter((row) => row.status === "open");
const playedGameId = async () => (await db.select().from(schema.gameSources).where(eq(schema.gameSources.externalId, played.id!)))[0].gameId;
const homeScorers = async () => (await db.select().from(schema.gameEvents)
  .where(and(eq(schema.gameEvents.gameId, await playedGameId()), eq(schema.gameEvents.side, "home")))).map((event) => event.playerId).sort();

before(async () => {
  await applySchema();
  await insertTestAdmin();
  const data = await insertDataset(db);
  sync = await insertSyncData(db, data, { realClock: true });
  kept = sync.players.midfielder;
  harness = createHarness(db);
  harness.clock = Date.now();
  harness.deps.fetcher = createMapFetcher(pages);
  setPages(goals);
  // The duplicate the admin made by hand, with a guessed date and a row of their own in Black's roster.
  duplicate = await withWrite({ actor: "admin", userId: TEST_ADMIN_ID, afterCommit }, async (writer) => {
    const row = await writer.insert(schema.players, { name: "Dublis Izdomāts", birthdate: "2011-01-01", adminNote: "datums aptuvens", status: "active", isVisible: false, createdAt: Date.now() });
    await writer.insert(schema.entryRosters, { entryId: sync.entries.black, playerId: row.id, number: 8, createdAt: Date.now() });
    return row.id;
  }, db);
});

describe("merging a duplicate player between runs of the sync", () => {
  test("the first run asks who the unnamed scorer is; the admin answers: the duplicate", async () => {
    await runOnce();
    const [question] = (await openProposals()).filter((row) => row.kind === "unknown_person");
    assert.ok(question, "asked");
    const answer = await applyProposal({ proposalId: question.id, version: proposalVersion(question), choice: { kind: "player", playerId: duplicate } },
      { userId: TEST_ADMIN_ID, db, afterCommit, now: () => harness.clock });
    assert.deepEqual(answer, { ok: true });
    assert.deepEqual(await homeScorers(), [sync.players.striker, duplicate].sort());
  });

  test("the merge moves the goal, the roster number and the answer to the player the source knows", async () => {
    const plan = await planPlayerMerge(kept, duplicate, db);
    assert.ok("ok" in plan, JSON.stringify(plan));
    assert.equal(plan.ok.answers, 1);
    assert.deepEqual(plan.ok.conflicts.map((conflict) => conflict.table), ["entry_rosters"]);
    assert.deepEqual(plan.ok.warnings.map((warning) => warning.split(" (")[0]), ["Abi vienā pieteikumā"], "the guessed date is no sign of two people");
    const result = await mergePlayers(kept, formData({
      mergedId: String(duplicate), version: plan.ok.version, [`conflict:${plan.ok.conflicts[0].key}`]: "a", confirmed: "on",
    }), by);
    assert.deepEqual(result, { ok: { keptId: kept, mergedId: duplicate } });
    assert.deepEqual(await homeScorers(), [sync.players.striker, kept].sort());
    const [row] = await db.select().from(schema.entryRosters).where(and(eq(schema.entryRosters.entryId, sync.entries.black), eq(schema.entryRosters.playerId, kept)));
    assert.equal(row.number, 8, "the number the admin typed on the duplicate's row");
    const [answer] = (await proposalRows(db)).filter((proposal) => proposal.kind === "unknown_person");
    assert.equal(JSON.parse(answer.afterJson!).answer.personId, kept);
    const [player] = await db.select().from(schema.players).where(eq(schema.players.id, kept));
    assert.equal(player.adminNote, null, "the date that stays is the source's exact one: no approximate marker");
  });

  test("the next run on the same pages: no error, nothing changed, nothing asked", async () => {
    const beforeRun = await dumpData(db);
    await nextRun();
    await lastRunsSucceeded(2);
    assert.deepEqual(await dumpData(db), beforeRun);
    assert.deepEqual(await openProposals(), []);
  });

  test("the protocol is still the sync's: a new version replaces it, with the answer naming the kept player", async () => {
    setPages([...goals, { side: "away", kind: "yellow", minute: 70, player: { name: "Viesis Vārtnieks" } }]);
    await nextRun();
    await lastRunsSucceeded(3);
    assert.equal((await db.select().from(schema.gameEvents).where(eq(schema.gameEvents.gameId, await playedGameId()))).length, 4);
    assert.deepEqual(await homeScorers(), [sync.players.striker, kept].sort());
    assert.deepEqual(await openProposals(), [], "no protocol_changed, no manual_differs, no question");
  });

  test("a repeat run changes nothing", async () => {
    const beforeRun = await dumpData(db);
    await nextRun();
    await lastRunsSucceeded(4);
    assert.deepEqual(await dumpData(db), beforeRun);
    assert.deepEqual(await openProposals(), []);
  });
});
