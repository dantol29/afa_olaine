import assert from "node:assert/strict";
import { before, describe, test } from "node:test";

import { eq } from "drizzle-orm";

import * as schema from "@/db/schema";
import { mergeOpponent, planOpponentMerge } from "@/app/admin/(protected)/pretinieki/opponent-writes";
import { planOurEntry, saveOurEntry } from "@/app/admin/(protected)/pretinieki/our-entry-writes";
import { createMapFetcher, type MapPage } from "@/lib/sync/fetch";
import { runSync } from "@/lib/sync/pipeline";
import { applyProposal } from "@/lib/sync/proposals/answer";
import { proposalVersion } from "@/lib/sync/proposals/version";
import { createHarness, type Harness } from "@/lib/sync/run/run-test-support";
import { startSyncRun } from "@/lib/sync/run/start";
import { insertDataset, type Dataset } from "../../../test/dataset";
import { applySchema, db, TEST_ADMIN_ID, insertTestAdmin } from "../../../test/db";
import { formData } from "../../../test/form";
import { BLACK_TEAM_URL, CID, CLUBS, insertSyncData, ORANGE_TEAM_URL, type SyncData } from "../../../test/sync-database";
import { lffTeamPage, type PageClub, type PageGame } from "../../../test/sync-pages";
import { proposalRows, runRows } from "../../../test/sync-run";

// The answer «Tā ir viena spēle» (an applied "same time" question) is kept by its key, which names both sides. Merging
// an opponent and "Tā ir mūsu komanda" give a side another record, so they move the answer to the new key: between
// real runs of the sync the source's repeated row stays one game and nothing is asked again. Only the answers of the
// changed championship move; rows that really differ are still asked about. The clock is real time, because the
// operations close questions at the real time and the next run must start after it. Every name is invented.

const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;
const by = { userId: TEST_ADMIN_ID, afterCommit: () => {} };

/** A second spelling of a known opponent, held as its own record: merged into the known one. */
const DUPLICATE: PageClub = { name: "FK Izdomājums Jaunie", clubId: "2005" };
/** One of our teams the sync took for an opponent: turned into our entry. */
const WHITE: PageClub = { name: "AFA Parauga White", clubId: "1009" };

const dateIn = (days: number) => new Date(Date.now() + days * DAY).toISOString().slice(0, 10);
// The source gives each of these rows twice, without a game number.
const againstDuplicate: PageGame = { id: null, date: dateIn(10), time: "15:00", home: CLUBS.black, away: DUPLICATE, protocol: null };
const againstWhite: PageGame = { id: null, date: dateIn(11), time: "15:00", home: CLUBS.black, away: WHITE, protocol: null };
/** Orange's list must not be empty (an empty list is not trusted). */
const orangeGame: PageGame = { id: "9305", date: dateIn(14), time: "12:00", home: CLUBS.otherOpponent, away: CLUBS.orange, protocol: null };

let data: Dataset;
let sync: SyncData;
let harness: Harness;
let duplicateOpponent: number;
let whiteOpponent: number;
let cupAnswer: number;
const pages: Record<string, MapPage> = {};

function setBlackPage(games: PageGame[]) {
  pages[BLACK_TEAM_URL] = lffTeamPage({ cid: CID, club: CLUBS.black, games });
  pages[ORANGE_TEAM_URL] = lffTeamPage({ cid: CID, club: CLUBS.orange, games: [orangeGame] });
}

/** The next run starts an hour after now: after the operations' real-time close of questions. */
async function nextRun() {
  harness.clock = Date.now() + HOUR;
  let later: (() => Promise<void>) | undefined;
  const answer = await startSyncRun({ kind: "all" }, null, harness.deps, runSync, (callback) => {
    later = callback;
  });
  assert.ok("runId" in answer, JSON.stringify(answer));
  await later!();
  const [run] = (await runRows(db)).filter((row) => row.sourceId === sync.sources.black).slice(-1);
  assert.deepEqual([run.status, run.errorText], ["success", null]);
}

const openSameTime = async () => (await proposalRows(db)).filter((row) => row.status === "open" && row.kind === "same_time");
const answers = async () => (await proposalRows(db)).filter((row) => row.status === "applied" && row.kind === "same_time");
const gamesOn = (date: string) => db.select().from(schema.games).where(eq(schema.games.date, date));

before(async () => {
  await applySchema();
  await insertTestAdmin();
  data = await insertDataset(db);
  sync = await insertSyncData(db, data, { realClock: true });
  const at = { createdAt: Date.UTC(2026, 0, 1) };
  [{ id: duplicateOpponent }] = await db.insert(schema.opponents).values({ sportId: data.sports.football, name: DUPLICATE.name, ...at }).returning();
  [{ id: whiteOpponent }] = await db.insert(schema.opponents).values({ sportId: data.sports.football, name: WHITE.name, ...at }).returning();
  harness = createHarness(db);
  harness.deps.fetcher = createMapFetcher(pages);
  setBlackPage([againstDuplicate, againstDuplicate, againstWhite, againstWhite]);
});

describe("«Tā ir viena spēle» survives a merge and «Tā ir mūsu komanda»", () => {
  test("each repeated row is asked about once; after «one game» the next run makes one game of it", async () => {
    await nextRun();
    const questions = await openSameTime();
    assert.equal(questions.length, 2);
    for (const question of questions) {
      assert.deepEqual(await applyProposal(
        { proposalId: question.id, version: proposalVersion(question) },
        { userId: TEST_ADMIN_ID, db, afterCommit: () => {}, now: () => Date.now() },
      ), { ok: true });
    }
    await nextRun();
    assert.equal((await gamesOn(againstDuplicate.date)).length, 1);
    assert.equal((await gamesOn(againstWhite.date)).length, 1);
    assert.deepEqual(await openSameTime(), []);
  });

  test("merging the opponent: the answer names the one that stays; still one game, nothing asked", async () => {
    const plan = await planOpponentMerge(duplicateOpponent, sync.opponents.main, db);
    assert.ok("ok" in plan, JSON.stringify(plan));
    assert.ok("ok" in await mergeOpponent(duplicateOpponent, formData({ targetId: String(sync.opponents.main), version: plan.ok.version }), by));
    const keys = (await answers()).map((row) => row.subjectKey);
    assert.ok(keys.includes(`newgame:${againstDuplicate.date}|15:00|e${sync.entries.black}-o${sync.opponents.main}`), keys.join(", "));
    await nextRun();
    const games = await gamesOn(againstDuplicate.date);
    assert.deepEqual(games.map((game) => game.awayOpponentId), [sync.opponents.main]);
    assert.deepEqual(await openSameTime(), []);
  });

  test("«Tā ir mūsu komanda»: the answer names the new entry; another championship's answer is not moved", async () => {
    // A cup where White stays an opponent (its game there keeps it), with an answer of its own about White.
    const at = { createdAt: Date.UTC(2026, 0, 1) };
    const [cup] = await db.insert(schema.championships).values({ seasonId: data.seasons.football, name: "Parauga kauss 2026", ...at }).returning();
    const [cupEntry] = await db.insert(schema.entries).values({ championshipId: cup.id, name: "AFA Parauga Black kausā", ...at }).returning();
    const [cupSource] = await db.insert(schema.sources).values({ entryId: cupEntry.id, type: "lff", isEnabled: false, ...at }).returning();
    await db.insert(schema.games).values({ homeEntryId: cupEntry.id, awayOpponentId: whiteOpponent, venueId: sync.venue, date: dateIn(-30), startTime: "11:00", ...at });
    const cupKey = `newgame:${dateIn(20)}|11:00|e${cupEntry.id}-o${whiteOpponent}`;
    [{ id: cupAnswer }] = await db.insert(schema.syncProposals).values({
      sourceId: cupSource.id, gameId: null, kind: "same_time", subjectKey: cupKey, message: "?", beforeJson: JSON.stringify({ identical: true }),
      afterJson: JSON.stringify({ observations: [{ sourceId: cupSource.id }, { sourceId: cupSource.id }] }), status: "applied", lastSeenAt: Date.now(), createdAt: Date.now(),
    }).returning();

    const target = { championshipId: sync.championship, entryId: null, name: WHITE.name, teamIds: [] };
    const plan = await planOurEntry(whiteOpponent, target, db);
    assert.ok("ok" in plan, JSON.stringify(plan));
    const saved = await saveOurEntry(whiteOpponent, formData({ championshipId: String(sync.championship), entryId: "", name: WHITE.name, version: plan.ok.version }), by);
    assert.ok("ok" in saved, JSON.stringify(saved));
    const whiteEntry = saved.ok.entryId;

    const rows = await answers();
    const keys = rows.map((row) => row.subjectKey);
    assert.ok(keys.includes(`newgame:${againstWhite.date}|15:00|e${sync.entries.black}-e${whiteEntry}`), keys.join(", "));
    assert.equal(rows.find((row) => row.id === cupAnswer)?.subjectKey, cupKey, "the cup's answer stays");
    await nextRun();
    const games = await gamesOn(againstWhite.date);
    assert.deepEqual(games.map((game) => [game.homeEntryId, game.awayEntryId]), [[sync.entries.black, whiteEntry]]);
    assert.deepEqual(await openSameTime(), []);
  });

  test("rows that really differ are still asked about", async () => {
    setBlackPage([againstDuplicate, { ...againstDuplicate, venue: "Demo halle" }, againstWhite, { ...againstWhite, venue: "Demo halle" }]);
    await nextRun();
    assert.equal((await openSameTime()).length, 2);
  });
});
