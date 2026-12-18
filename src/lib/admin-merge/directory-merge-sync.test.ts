import assert from "node:assert/strict";
import { before, describe, test } from "node:test";

import { asc, eq } from "drizzle-orm";

import * as schema from "@/db/schema";
import { mergeOpponent, planOpponentMerge } from "@/app/admin/(protected)/pretinieki/opponent-writes";
import { mergeVenue, planVenueMerge } from "@/app/admin/(protected)/vietas/venue-writes";
import { proposalReferences } from "@/lib/admin-merge/proposal-references";
import { createMapFetcher, type MapPage } from "@/lib/sync/fetch";
import { runSync } from "@/lib/sync/pipeline";
import { createHarness, type Harness } from "@/lib/sync/run/run-test-support";
import { startSyncRun } from "@/lib/sync/run/start";
import type { ProposalKind } from "@/lib/sync/types";
import { withWrite } from "@/lib/write/audit-write";
import { insertDataset, type Dataset } from "../../../test/dataset";
import { applySchema, db, TEST_ADMIN_ID, insertTestAdmin } from "../../../test/db";
import { formData } from "../../../test/form";
import { BLACK_TEAM_URL, CID, CLUBS, insertSyncData, ORANGE_TEAM_URL, PEOPLE, type SyncData } from "../../../test/sync-database";
import { lffTeamPage, type PageClub, type PageGame } from "../../../test/sync-pages";
import { dumpData, proposalRows, runRows } from "../../../test/sync-run";

// "Apvienot ar…" for venues and opponents between real runs of the sync, on the site's own database (the merges write
// through it). A venue and an opponent the sync already used are merged into the ones that stay; then the sync runs
// again on the same pages: no write error, nothing new to ask about the merged names, nothing changed, and the game's
// venue is still the sync's to change (the merge does not make it a manual value). The clock is real time, because a
// merge closes questions at the real time and the next run must start after it. Every name is invented.

const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;
const afterCommit = () => {};
const by = { userId: TEST_ADMIN_ID, afterCommit };

/** A second spelling the database holds as its own venue / opponent: the duplicates to merge. */
const DUPLICATE_VENUE = "Parauga sporta laukums";
const OTHER_VENUE = "Demo halle";
const DUPLICATE_CLUB: PageClub = { name: "FK Izdomājums Jaunie", clubId: "2005" };

let data: Dataset;
let sync: SyncData;
let harness: Harness;
let duplicateVenue: number;
let otherVenue: number;
let duplicateOpponent: number;
const pages: Record<string, MapPage> = {};

const dateIn = (days: number) => new Date(Date.now() + days * DAY).toISOString().slice(0, 10);
const atDuplicateVenue: PageGame = { id: "9101", date: dateIn(10), time: "15:00", home: CLUBS.black, away: CLUBS.opponent, venue: DUPLICATE_VENUE, protocol: null };
const noTimeAtDuplicateVenue: PageGame = { id: "9102", date: dateIn(11), time: null, home: CLUBS.black, away: CLUBS.opponent, venue: DUPLICATE_VENUE, protocol: null };
const againstDuplicate: PageGame = { id: "9103", date: dateIn(12), time: "15:00", home: CLUBS.black, away: DUPLICATE_CLUB, protocol: null };
const noTimeAgainstDuplicate: PageGame = { id: "9104", date: dateIn(13), time: null, home: CLUBS.black, away: DUPLICATE_CLUB, protocol: null };

/** Orange's list must not be empty (an empty list is not trusted): one game of its own, untouched by the merges. */
const orangeGame: PageGame = { id: "9105", date: dateIn(14), time: "12:00", home: CLUBS.otherOpponent, away: CLUBS.orange, protocol: null };

const rosterRow = (person: { name: string; lffId: string; birthdate: string }) => ({ personId: person.lffId, name: person.name, birthDate: person.birthdate });

function setPages(blackGames: PageGame[]) {
  pages[BLACK_TEAM_URL] = lffTeamPage({ cid: CID, club: CLUBS.black, games: blackGames, roster: [rosterRow(PEOPLE.striker), rosterRow(PEOPLE.midfielder)] });
  pages[ORANGE_TEAM_URL] = lffTeamPage({ cid: CID, club: CLUBS.orange, games: [orangeGame], roster: [rosterRow(PEOPLE.orangePlayer)] });
}

async function runOnce() {
  let later: (() => Promise<void>) | undefined;
  const answer = await startSyncRun({ kind: "all" }, null, harness.deps, runSync, (callback) => {
    later = callback;
  });
  assert.ok("runId" in answer, JSON.stringify(answer));
  await later!();
}

/** The next run starts an hour after now: after the merge's real-time close of questions. */
async function nextRun() {
  harness.clock = Date.now() + HOUR;
  await runOnce();
}

const gameOf = async (externalId: string) => {
  const [link] = await db.select().from(schema.gameSources).where(eq(schema.gameSources.externalId, externalId));
  assert.ok(link, `game ${externalId} exists`);
  const [game] = await db.select().from(schema.games).where(eq(schema.games.id, link.gameId));
  return game;
};
const openProposals = async () => (await proposalRows(db)).filter((row) => row.status === "open");
const lastRunsAllSucceeded = async () => {
  const runs = await runRows(db);
  assert.deepEqual(runs.slice(-3).map((row) => [row.status, row.errorText]), [["success", null], ["success", null], ["success", null]]);
};
const names = (rows: { kind: string; subjectKey: string }[]) => rows.map((row) => `${row.kind} ${row.subjectKey}`).sort();
const refs = (row: typeof schema.syncProposals.$inferSelect) => proposalReferences({
  kind: row.kind as ProposalKind, subjectKey: row.subjectKey, before: JSON.parse(row.beforeJson ?? "null"), after: JSON.parse(row.afterJson ?? "null"),
});
const mergeJournal = async (mergedId: number, from: number) => (await db.select().from(schema.auditLog).orderBy(asc(schema.auditLog.id)))
  .filter((row) => row.id > from).map((row) => ({ actor: row.actor, table: row.tableName, action: row.action, merge: JSON.parse(row.afterJson ?? "{}").merge === mergedId }));
const lastAuditId = async () => (await db.select().from(schema.auditLog).orderBy(asc(schema.auditLog.id))).at(-1)?.id ?? 0;

before(async () => {
  await applySchema();
  await insertTestAdmin();
  data = await insertDataset(db);
  sync = await insertSyncData(db, data, { realClock: true });
  const at = { createdAt: Date.UTC(2026, 0, 1) };
  [{ id: duplicateVenue }] = await db.insert(schema.venues).values({ name: DUPLICATE_VENUE, ...at }).returning();
  [{ id: otherVenue }] = await db.insert(schema.venues).values({ name: OTHER_VENUE, ...at }).returning();
  [{ id: duplicateOpponent }] = await db.insert(schema.opponents).values({ sportId: data.sports.football, name: DUPLICATE_CLUB.name, ...at }).returning();
  harness = createHarness(db);
  harness.clock = Date.now();
  harness.deps.fetcher = createMapFetcher(pages);
  setPages([atDuplicateVenue, noTimeAtDuplicateVenue, againstDuplicate, noTimeAgainstDuplicate]);
});

describe("merging a venue and an opponent the sync uses, then the next runs", () => {
  test("the first run uses the duplicates and asks about the two games without a time", async () => {
    await runOnce();
    assert.equal((await gameOf("9101")).venueId, duplicateVenue);
    assert.equal((await gameOf("9103")).awayOpponentId, duplicateOpponent);
    const open = await openProposals();
    assert.deepEqual(names(open), ["no_time newgame:lff|9102", "no_time newgame:lff|9104"]);
    assert.ok(refs(open[0]).venues.has(duplicateVenue));
    assert.ok(refs(open[1]).opponents.has(duplicateOpponent));
  });

  test("the venue merge moves the game with the merge mark and closes the question naming the merged venue", async () => {
    const plan = await planVenueMerge(duplicateVenue, sync.venue, db);
    assert.ok("ok" in plan);
    assert.deepEqual([plan.ok.games, plan.ok.proposals], [1, 1]);
    const from = await lastAuditId();
    const merged = await mergeVenue(duplicateVenue, formData({ targetId: String(sync.venue), version: plan.ok.version }), by);
    assert.deepEqual(merged, { ok: { targetId: sync.venue } });
    assert.equal((await gameOf("9101")).venueId, sync.venue);
    const journal = await mergeJournal(duplicateVenue, from);
    assert.ok(journal.length > 0 && journal.every((row) => row.actor === "admin" && row.merge), JSON.stringify(journal));
    assert.deepEqual(journal.filter((row) => row.table === "venues").map((row) => row.action), ["delete"]);
    const question = (await proposalRows(db)).find((row) => row.subjectKey === "newgame:lff|9102")!;
    assert.equal(question.status, "outdated");
  });

  test("the opponent merge moves the game and closes the question naming the merged opponent", async () => {
    const plan = await planOpponentMerge(duplicateOpponent, sync.opponents.main, db);
    assert.ok("ok" in plan);
    assert.deepEqual([plan.ok.games, plan.ok.proposals], [1, 1]);
    const from = await lastAuditId();
    const merged = await mergeOpponent(duplicateOpponent, formData({ targetId: String(sync.opponents.main), version: plan.ok.version }), by);
    assert.deepEqual(merged, { ok: { targetId: sync.opponents.main } });
    assert.equal((await gameOf("9103")).awayOpponentId, sync.opponents.main);
    assert.ok((await mergeJournal(duplicateOpponent, from)).every((row) => row.actor === "admin" && row.merge));
    assert.equal((await proposalRows(db)).find((row) => row.subjectKey === "newgame:lff|9104")!.status, "outdated");
    assert.deepEqual(await openProposals(), []);
  });

  test("the next run on the same pages: no error, no club change, the two questions asked again about what stays", async () => {
    const beforeRun = await dumpData(db);
    await nextRun();
    await lastRunsAllSucceeded();
    assert.deepEqual(await dumpData(db), beforeRun, "the merged names are known variants: nothing to change, no journal row");
    const open = await openProposals();
    assert.deepEqual(names(open), ["no_time newgame:lff|9102", "no_time newgame:lff|9104"], "no question about the merged names");
    assert.ok(refs(open[0]).venues.has(sync.venue) && !refs(open[0]).venues.has(duplicateVenue));
    assert.ok(refs(open[1]).opponents.has(sync.opponents.main) && !refs(open[1]).opponents.has(duplicateOpponent));
  });

  test("a repeat run changes nothing and asks nothing new", async () => {
    const beforeRun = await dumpData(db);
    const proposalsBefore = await proposalRows(db);
    await nextRun();
    await lastRunsAllSucceeded();
    assert.deepEqual(await dumpData(db), beforeRun);
    assert.deepEqual((await proposalRows(db)).map((row) => [row.id, row.status, row.afterJson]), proposalsBefore.map((row) => [row.id, row.status, row.afterJson]));
  });

  test("the moved venue is still the sync's: a new venue in the source is written, not proposed", async () => {
    setPages([{ ...atDuplicateVenue, venue: OTHER_VENUE }, noTimeAtDuplicateVenue, againstDuplicate, noTimeAgainstDuplicate]);
    await nextRun();
    await lastRunsAllSucceeded();
    assert.equal((await gameOf("9101")).venueId, otherVenue);
    assert.deepEqual((await openProposals()).filter((row) => row.kind === "manual_differs"), []);
  });

  test("control: the admin's own (unmarked) change of the venue makes it manual, and the source's value is only proposed", async () => {
    const game = await gameOf("9101");
    await withWrite({ actor: "admin", userId: TEST_ADMIN_ID, afterCommit }, (writer) => writer.update(schema.games, { id: game.id }, { venueId: sync.venue }), db);
    await nextRun();
    assert.equal((await gameOf("9101")).venueId, sync.venue);
    assert.deepEqual(names((await openProposals()).filter((row) => row.kind === "manual_differs")), [`manual_differs game:${game.id}|venueId`]);
  });
});
