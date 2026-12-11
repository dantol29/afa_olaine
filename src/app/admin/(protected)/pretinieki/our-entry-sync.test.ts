import assert from "node:assert/strict";
import { formatFullDate } from "@/lib/date-display";
import { before, describe, test } from "node:test";

import { and, asc, eq, or } from "drizzle-orm";

import * as schema from "@/db/schema";
import { createMapFetcher, type MapPage } from "@/lib/sync/fetch";
import { runSync } from "@/lib/sync/pipeline";
import { createHarness, type Harness } from "@/lib/sync/run/run-test-support";
import { startSyncRun } from "@/lib/sync/run/start";
import { withWrite } from "@/lib/write/audit-write";
import { insertDataset, type Dataset } from "../../../../../test/dataset";
import { applySchema, db, TEST_ADMIN_ID, insertTestAdmin } from "../../../../../test/db";
import { formData } from "../../../../../test/form";
import { BLACK_TEAM_URL, CID, CLUBS, insertSyncData, ORANGE_TEAM_URL, PEOPLE, type SyncData } from "../../../../../test/sync-database";
import { lffProtocolPage, lffTeamPage, type PageClub, type PageEvent, type PageGame } from "../../../../../test/sync-pages";
import { dumpData, proposalRows, runRows } from "../../../../../test/sync-run";
import { REREAD_EXPIRED_MESSAGE, REREAD_EXPIRY_DAYS } from "@/lib/sync/solve/protocol";
import { OUR_ENTRY_STALE_MESSAGE, type OurEntryPlan, planOurEntry, saveOurEntry } from "./our-entry-writes";

// "Tā ir mūsu komanda" between real runs of the sync, on the site's own database (the tool writes through it). Two of
// our teams were taken for opponents: "White" (only in this championship: the opponent is deleted) and "Grey" (it
// also has a game in a cup: the opponent stays). After the tool the next runs read the moved games' protocols again
// with our side: the old game (older than 14 days) and the one past the 48-hour window are replaced, the people the
// source numbers are bound, the rest asked about, a manual protocol only proposed; a protocol page the source does not
// give leaves its "read again" open. A repeat run changes nothing. The clock is real time, because the tool closes
// questions at the real time and the next run must start after it. Every name is invented.

const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;
const afterCommit = () => {};
const by = { userId: TEST_ADMIN_ID, afterCommit };

const WHITE: PageClub = { name: "AFA Parauga White", clubId: "1009" };
const GREY: PageClub = { name: "AFA Parauga Grey", clubId: "1010" };
const WHITE_PLAYER = { name: "Vilis Baltais", lffId: "70009", birthdate: "2011-03-03" };

const dateIn = (days: number) => new Date(Date.now() + days * DAY).toISOString().slice(0, 10);
const recent: PageGame = { id: "9201", date: dateIn(-3), time: "10:00", home: CLUBS.black, away: WHITE, score: [2, 1], protocol: "/speles/game-9201/" };
const old: PageGame = { id: "9202", date: dateIn(-20), time: "10:00", home: WHITE, away: CLUBS.black, score: [2, 0], protocol: "/speles/game-9202/" };
const manual: PageGame = { id: "9203", date: dateIn(-5), time: "12:00", home: CLUBS.black, away: WHITE, score: [1, 0], protocol: "/speles/game-9203/" };
const future: PageGame = { id: "9204", date: dateIn(10), time: "15:00", home: CLUBS.black, away: WHITE, protocol: null };
const grey: PageGame = { id: "9205", date: dateIn(-4), time: "10:00", home: CLUBS.black, away: GREY, score: [0, 1], protocol: "/speles/game-9205/" };
/** Orange's list must not be empty (an empty list is not trusted). */
const orangeGame: PageGame = { id: "9206", date: dateIn(14), time: "12:00", home: CLUBS.otherOpponent, away: CLUBS.orange, protocol: null };

const striker = { name: PEOPLE.striker.name, id: PEOPLE.striker.lffId };
const midfielder = { name: PEOPLE.midfielder.name, id: PEOPLE.midfielder.lffId };
const whitePlayer = { name: WHITE_PLAYER.name, id: WHITE_PLAYER.lffId };
const PROTOCOLS: [PageGame, PageEvent[]][] = [
  [recent, [{ side: "home", kind: "goal", minute: 10, player: striker }, { side: "home", kind: "goal", minute: 30, player: midfielder }, { side: "away", kind: "goal", minute: 70, player: whitePlayer }]],
  [old, [{ side: "home", kind: "goal", minute: 15, player: whitePlayer }, { side: "home", kind: "goal", minute: 55, player: { name: "Nezināmais Baltais" } }]],
  [manual, [{ side: "home", kind: "goal", minute: 20, player: striker }]],
  [grey, [{ side: "away", kind: "goal", minute: 40, player: { name: "Pelēkais Spēlētājs" } }]],
];

let data: Dataset;
let sync: SyncData;
let harness: Harness;
let whiteOpponent: number;
let greyOpponent: number;
let greyEntry: number;
let cupEntry: number;
let cupSource: number;
let whitePlayerId: number;
const pages: Record<string, MapPage> = {};

const rosterRow = (person: { name: string; lffId: string; birthdate: string }) => ({ personId: person.lffId, name: person.name, birthDate: person.birthdate });
const protocolUrl = (game: PageGame) => `https://lff.lv${game.protocol}`;

function setPages() {
  pages[BLACK_TEAM_URL] = lffTeamPage({ cid: CID, club: CLUBS.black, games: [recent, old, manual, future, grey], roster: [rosterRow(PEOPLE.striker), rosterRow(PEOPLE.midfielder)] });
  pages[ORANGE_TEAM_URL] = lffTeamPage({ cid: CID, club: CLUBS.orange, games: [orangeGame], roster: [rosterRow(PEOPLE.orangePlayer)] });
  for (const [game, events] of PROTOCOLS) {
    pages[protocolUrl(game)] = lffProtocolPage({ cid: CID, date: game.date, time: game.time!, home: game.home, away: game.away, score: game.score ?? null, events });
  }
}

async function runOnce() {
  let later: (() => Promise<void>) | undefined;
  const answer = await startSyncRun({ kind: "all" }, null, harness.deps, runSync, (callback) => {
    later = callback;
  });
  assert.ok("runId" in answer, JSON.stringify(answer));
  await later!();
}

/** The next run starts an hour after now: after the tool's real-time close of questions. */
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
const eventsOf = async (externalId: string) => {
  const game = await gameOf(externalId);
  return (await db.select().from(schema.gameEvents).where(eq(schema.gameEvents.gameId, game.id)).orderBy(asc(schema.gameEvents.sequence)))
    .map((row) => [row.side, row.playerId, row.playerName, row.minute]);
};
const openProposals = async () => (await proposalRows(db)).filter((row) => row.status === "open");
const rereads = async () => (await proposalRows(db)).filter((row) => row.kind === "reread").map((row) => [row.gameId, row.status]);
const lastAuditId = async () => (await db.select().from(schema.auditLog).orderBy(asc(schema.auditLog.id))).at(-1)?.id ?? 0;
const journalSince = async (from: number) => (await db.select().from(schema.auditLog).orderBy(asc(schema.auditLog.id)))
  .filter((row) => row.id > from).map((row) => [row.tableName, row.action, row.actor, JSON.parse(row.afterJson ?? "{}").merge ?? null]);
const lastRunsSucceeded = async (count: number) => {
  const runs = await runRows(db);
  assert.deepEqual(runs.slice(-count).map((row) => row.status), Array(count).fill("success"), JSON.stringify(runs.slice(-count)));
};

const target = (entryId: number | null, name = "", teamIds: number[] = []) => ({ championshipId: sync.championship, entryId, name, teamIds });
const planOk = async (opponentId: number, entryId: number | null, name = ""): Promise<OurEntryPlan> => {
  const plan = await planOurEntry(opponentId, target(entryId, name), db);
  assert.ok("ok" in plan, JSON.stringify(plan));
  return plan.ok;
};
/** An open question of a connection, as the sync stores it. */
async function insertQuestion(sourceId: number, kind: string, subjectKey: string, before: unknown, after: unknown): Promise<number> {
  const now = Date.now();
  const [row] = await db.insert(schema.syncProposals).values({
    sourceId, gameId: null, kind, subjectKey, message: "?", beforeJson: before === null ? null : JSON.stringify(before), afterJson: JSON.stringify(after),
    status: "open", lastSeenAt: now, createdAt: now,
  }).returning();
  return row.id;
}
const statusOf = async (id: number) => (await proposalRows(db)).find((row) => row.id === id)!.status;
const setBlackEnabled = (isEnabled: boolean) => db.update(schema.sources).set({ isEnabled }).where(eq(schema.sources.id, sync.sources.black));

const save = (opponentId: number, entryId: number | null, name: string, version: string, teamIds: number[] = []) => {
  const data = formData({ championshipId: String(sync.championship), entryId: entryId === null ? "" : String(entryId), name, version });
  for (const teamId of teamIds) data.append("teamIds", String(teamId));
  return saveOurEntry(opponentId, data, by);
};

before(async () => {
  await applySchema();
  await insertTestAdmin();
  data = await insertDataset(db);
  sync = await insertSyncData(db, data);
  const at = { createdAt: Date.UTC(2026, 0, 1) };
  // Two of our teams the sync once took for opponents; White also has its club number as the opponent's variant.
  [{ id: whiteOpponent }] = await db.insert(schema.opponents).values({ sportId: data.sports.football, name: WHITE.name, ...at }).returning();
  await db.insert(schema.opponentAliases).values({ ownerId: whiteOpponent, kind: "external_id", sourceType: "lff", value: WHITE.clubId, ...at });
  [{ id: greyOpponent }] = await db.insert(schema.opponents).values({ sportId: data.sports.football, name: GREY.name, ...at }).returning();
  // Grey is already an entry of the championship, under another name.
  [{ id: greyEntry }] = await db.insert(schema.entries).values({ championshipId: sync.championship, name: "AFA Parauga Pelēkā", ...at }).returning();
  // A cup of the same season: an entry with White's club number (fine: numbers are unique within a championship), and
  // a manual game of Black's cup entry against Grey, which keeps the opponent Grey.
  const [cup] = await db.insert(schema.championships).values({ seasonId: data.seasons.football, name: "Parauga kauss 2026", ...at }).returning();
  [{ id: cupEntry }] = await db.insert(schema.entries).values({ championshipId: cup.id, name: "AFA Parauga Black kausā", ...at }).returning();
  await db.insert(schema.entryAliases).values({ ownerId: cupEntry, kind: "external_id", sourceType: "lff", value: WHITE.clubId, ...at });
  [{ id: cupSource }] = await db.insert(schema.sources).values({ entryId: cupEntry, type: "lff", isEnabled: false, ...at }).returning();
  await db.insert(schema.games).values({ homeEntryId: cupEntry, awayOpponentId: greyOpponent, venueId: sync.venue, date: dateIn(-30), startTime: "11:00", ...at });
  const [player] = await db.insert(schema.players).values({ name: WHITE_PLAYER.name, birthdate: WHITE_PLAYER.birthdate, status: "active", isVisible: true, ...at }).returning();
  whitePlayerId = player.id;
  await db.insert(schema.playerAliases).values({ ownerId: whitePlayerId, kind: "external_id", sourceType: "lff", value: WHITE_PLAYER.lffId, ...at });
  harness = createHarness(db);
  harness.clock = Date.now();
  harness.deps.fetcher = createMapFetcher(pages);
  setPages();
});

describe("«Tā ir mūsu komanda» between runs of the sync", () => {
  test("the first run takes White and Grey for opponents; the admin edits one protocol by hand", async () => {
    await runOnce();
    await lastRunsSucceeded(1);
    for (const game of [recent, manual, future]) assert.equal((await gameOf(game.id!)).awayOpponentId, whiteOpponent);
    assert.equal((await gameOf(old.id!)).homeOpponentId, whiteOpponent);
    assert.equal((await gameOf(grey.id!)).awayOpponentId, greyOpponent);
    // The opponents' names are text in the protocols.
    assert.deepEqual(await eventsOf(old.id!), [["home", null, WHITE_PLAYER.name, 15], ["home", null, "Nezināmais Baltais", 55]]);
    const [goal] = await db.select().from(schema.gameEvents).where(eq(schema.gameEvents.gameId, (await gameOf(manual.id!)).id));
    await withWrite({ actor: "admin", userId: TEST_ADMIN_ID, afterCommit }, (writer) => writer.update(schema.gameEvents, { id: goal.id }, { minute: 21 }), db);
    assert.deepEqual(await openProposals(), []);
  });

  test("refused: our entry as the other side of its own game, and a number another entry of the championship has", async () => {
    const self = await planOurEntry(whiteOpponent, target(sync.entries.black), db);
    assert.ok("error" in self && /nevar spēlēt pret sevi/.test(self.error), JSON.stringify(self));
    const [taken] = await db.insert(schema.entryAliases).values({ ownerId: sync.entries.orange, kind: "external_id", sourceType: "lff", value: WHITE.clubId, createdAt: Date.now() }).returning();
    const number = await planOurEntry(whiteOpponent, target(null, WHITE.name), db);
    assert.ok("error" in number && number.error.includes(WHITE.clubId) && number.error.includes(CLUBS.orange.name), JSON.stringify(number));
    await db.delete(schema.entryAliases).where(eq(schema.entryAliases.id, taken.id));
    // A name another entry has: choose that entry instead.
    const name = await planOurEntry(whiteOpponent, target(null, CLUBS.orange.name), db);
    assert.ok("error" in name && /izvēlieties to/.test(name.error), JSON.stringify(name));
  });

  test("the plan: the games of this championship, what happens to each protocol, the variants, the opponent deleted", async () => {
    const plan = await planOk(whiteOpponent, null, WHITE.name);
    assert.deepEqual(plan.entry, { id: null, name: WHITE.name });
    assert.deepEqual(plan.games.map((game) => [game.date, game.side, game.protocol]), [
      [old.date, "home", "reread"], [recent.date, "away", "reread"], [manual.date, "away", "manual"], [future.date, "away", "later"],
    ].sort((a, b) => a[0].localeCompare(b[0])));
    assert.deepEqual(plan.aliases, [{ kind: "external_id", sourceType: "lff", value: WHITE.clubId }], "the name is the entry's own; the cup entry's number does not stop it");
    assert.deepEqual([plan.otherGames, plan.opponentRemoved, plan.warnings], [0, true, []]);
    // Only a disabled connection gives the played games: their protocols stay as they are (text names).
    await setBlackEnabled(false);
    try {
      const disabled = await planOk(whiteOpponent, null, WHITE.name);
      assert.deepEqual(disabled.games.map((game) => game.protocol).sort(), ["later", "text", "text", "text"]);
    } finally {
      await setBlackEnabled(true);
    }
  });

  test("stale screen: a game edited in another tab after «Pārbaudīt» refuses the save, nothing is written", async () => {
    const plan = await planOk(whiteOpponent, null, WHITE.name);
    await withWrite({ actor: "admin", userId: TEST_ADMIN_ID, afterCommit }, (writer) => writer.update(schema.games, { id: plan.games[0].id }, { notes: "Pārcelta no rīta" }), db);
    const from = await lastAuditId();
    assert.deepEqual(await save(whiteOpponent, null, WHITE.name, plan.version), { error: OUR_ENTRY_STALE_MESSAGE });
    assert.deepEqual(await journalSince(from), []);
  });

  test("save: a new entry, the games on our side with the merge mark, the number as its variant, «read again», White deleted", async () => {
    // A question of the cup's connection naming White: White is deleted, so it is closed though of another championship.
    const cupQuestion = await insertQuestion(cupSource, "id_conflict", `opponent:football|lff|${WHITE.name}`,
      { byName: { kind: "opponent", opponentId: whiteOpponent }, byNumber: { kind: "entry", entryId: cupEntry } }, { name: WHITE.name, externalId: WHITE.clubId, logoUrl: null });
    const withoutTeams = await planOk(whiteOpponent, null, WHITE.name);
    assert.equal(withoutTeams.proposals, 1);
    const planned = await planOurEntry(whiteOpponent, target(null, WHITE.name, [data.teams.main]), db);
    assert.ok("ok" in planned, JSON.stringify(planned));
    const plan = planned.ok;
    assert.equal(plan.teams.length, 1);
    assert.notEqual(plan.version, withoutTeams.version, "the teams are part of what the admin saw");
    assert.deepEqual(await save(whiteOpponent, null, WHITE.name, plan.version), { error: OUR_ENTRY_STALE_MESSAGE });
    const from = await lastAuditId();
    const saved = await save(whiteOpponent, null, WHITE.name, plan.version, [data.teams.main]);
    assert.ok("ok" in saved, JSON.stringify(saved));
    const entryId = saved.ok.entryId;
    assert.deepEqual([saved.ok.opponentRemoved, saved.ok.rereads], [true, 3]);
    assert.equal(await statusOf(cupQuestion), "outdated");
    for (const game of [recent, manual, future]) {
      const row = await gameOf(game.id!);
      assert.deepEqual([row.awayEntryId, row.awayOpponentId, row.homeEntryId], [entryId, null, sync.entries.black]);
    }
    const oldGame = await gameOf(old.id!);
    assert.deepEqual([oldGame.homeEntryId, oldGame.homeOpponentId, oldGame.homeScore, oldGame.awayScore], [entryId, null, 2, 0], "home stays home, the score keeps its meaning");
    assert.deepEqual(await db.select().from(schema.opponents).where(eq(schema.opponents.id, whiteOpponent)), []);
    const numbers = await db.select().from(schema.entryAliases).where(eq(schema.entryAliases.ownerId, entryId));
    assert.deepEqual(numbers.map((row) => [row.kind, row.sourceType, row.value]), [["external_id", "lff", WHITE.clubId]]);
    const journal = await journalSince(from);
    assert.deepEqual(journal[0], ["entries", "create", "admin", null], "the new entry is the admin's own choice");
    assert.deepEqual(journal[1], ["entry_teams", "create", "admin", null], "and so is its team");
    assert.deepEqual((await db.select().from(schema.entryTeams).where(eq(schema.entryTeams.entryId, entryId))).map((link) => link.teamId), [data.teams.main]);
    assert.ok(journal.slice(2).every(([, , actor, merge]) => actor === "admin" && merge === whiteOpponent), JSON.stringify(journal));
    assert.deepEqual(journal.slice(2).map(([table, action]) => `${table} ${action}`), [
      ...Array(4).fill("games update"), "entry_aliases create", "opponent_aliases delete", "opponents delete",
    ]);
    const games = await Promise.all([recent, old, manual].map((game) => gameOf(game.id!)));
    assert.deepEqual((await rereads()).sort(), games.map((game) => [game.id, "open"]).sort());
  });

  test("the next run, the old game's protocol page missing: the moved protocols are read again with our side", async () => {
    const oldPage = pages[protocolUrl(old)];
    delete pages[protocolUrl(old)];
    await nextRun();
    // Past the 48-hour window, yet replaced by itself: the side changed, not the source. The number binds White's scorer.
    assert.deepEqual(await eventsOf(recent.id!), [
      ["home", sync.players.striker, null, 10], ["home", sync.players.midfielder, null, 30], ["away", whitePlayerId, null, 70],
    ]);
    // The manual protocol is not overwritten: only proposed.
    assert.deepEqual((await eventsOf(manual.id!)).map((row) => row[3]), [21]);
    const [recentGame, oldGame, manualGame] = await Promise.all([recent, old, manual].map((game) => gameOf(game.id!)));
    assert.deepEqual((await openProposals()).map((row) => [row.kind, row.gameId]).sort(), [
      ["protocol_changed", manualGame.id], ["reread", oldGame.id],
    ].sort(), "no question about White's name; the old game waits for its page");
    assert.deepEqual((await rereads()).sort(), [[recentGame.id, "applied"], [oldGame.id, "open"], [manualGame.id, "applied"]].sort());
    pages[protocolUrl(old)] = oldPage;
  });

  test("with the page back, the game older than 14 days is read again: the known scorer bound, the other asked about", async () => {
    await nextRun();
    await lastRunsSucceeded(1);
    assert.deepEqual(await eventsOf(old.id!), [["home", whitePlayerId, null, 15], ["home", null, "Nezināmais Baltais", 55]], "the unknown scorer stays text, with a question");
    const oldGame = await gameOf(old.id!);
    const open = await openProposals();
    assert.deepEqual(open.filter((row) => row.gameId === oldGame.id).map((row) => row.kind), ["unknown_person"]);
    assert.ok((await rereads()).every(([, status]) => status === "applied"));
  });

  test("Grey: an existing entry; the opponent stays (a cup game), its game there untouched; the next run knows Grey as ours", async () => {
    // Grey also goes by a variant name. Open questions about Grey: one of this championship's connection naming it and
    // one about its variant (both closed by the tool), one of the cup's (kept: Grey stays and plays there).
    const VARIANT = "AFA Pelēkie";
    await db.insert(schema.opponentAliases).values({ ownerId: greyOpponent, kind: "name", sourceType: null, value: VARIANT, createdAt: Date.now() });
    const here = await insertQuestion(sync.sources.black, "id_conflict", `opponent:football|lff|${GREY.name}`,
      { byName: { kind: "opponent", opponentId: greyOpponent }, byNumber: { kind: "entry", entryId: greyEntry } }, { name: GREY.name, externalId: GREY.clubId, logoUrl: null });
    const variant = await insertQuestion(sync.sources.black, "unknown_opponent", `opponent:football|lff|${VARIANT}`, null, { name: VARIANT, externalId: null, logoUrl: null });
    const elsewhere = await insertQuestion(cupSource, "no_time", `newgame:${dateIn(20)}||e${cupEntry}-o${greyOpponent}`, null, { observations: [] });
    // Grey's entry already has the game, entered by hand: a warning, not a refusal.
    const [twin] = await db.insert(schema.games).values({
      homeEntryId: sync.entries.black, awayEntryId: greyEntry, venueId: sync.venue, date: grey.date, startTime: grey.time!, createdAt: Date.now(),
    }).returning();
    const warned = await planOk(greyOpponent, greyEntry);
    assert.equal(warned.warnings.length, 1);
    assert.ok(warned.warnings[0].includes(String(twin.id)) && warned.warnings[0].includes(formatFullDate(grey.date)), warned.warnings[0]);
    await db.delete(schema.games).where(eq(schema.games.id, twin.id));
    const plan = await planOk(greyOpponent, greyEntry);
    assert.deepEqual([plan.games.length, plan.otherGames, plan.opponentRemoved, plan.proposals, plan.warnings], [1, 1, false, 2, []]);
    assert.deepEqual(plan.aliases, [{ kind: "name", sourceType: null, value: GREY.name }, { kind: "name", sourceType: null, value: VARIANT }]);
    assert.deepEqual(plan.games.map((game) => game.protocol), ["reread"]);
    const saved = await save(greyOpponent, greyEntry, "", plan.version);
    assert.deepEqual(saved, { ok: { entryId: greyEntry, opponentRemoved: false, rereads: 1 } });
    const [cupGame] = await db.select().from(schema.games).where(or(eq(schema.games.homeOpponentId, greyOpponent), eq(schema.games.awayOpponentId, greyOpponent)));
    assert.equal(cupGame.homeEntryId, cupEntry, "the cup game still has the opponent");
    assert.deepEqual([await statusOf(here), await statusOf(variant), await statusOf(elsewhere)], ["outdated", "outdated", "open"], "the cup's question stays: Grey stays");
    await nextRun();
    await lastRunsSucceeded(1);
    const game = await gameOf(grey.id!);
    assert.deepEqual([game.awayEntryId, game.awayOpponentId], [greyEntry, null], "recognised as our entry by the name, though the opponent keeps it");
    const open = await openProposals();
    assert.deepEqual(open.filter((row) => row.gameId === game.id).map((row) => row.kind), ["unknown_person"], "the scorer of our side is asked about");
    assert.deepEqual(open.filter((row) => ["unknown_opponent", "looks_like_us", "id_conflict", "same_game"].includes(row.kind)), []);
    assert.deepEqual((await proposalRows(db)).filter((row) => row.kind === "reread" && row.gameId === game.id).map((row) => row.status), ["applied"]);
  });

  test("a repeat run changes nothing and asks nothing new", async () => {
    await nextRun();
    const beforeRun = await dumpData(db);
    const proposalsBefore = await proposalRows(db);
    await nextRun();
    await lastRunsSucceeded(2);
    assert.deepEqual(await dumpData(db), beforeRun);
    assert.deepEqual((await proposalRows(db)).map((row) => [row.id, row.status, row.afterJson]), proposalsBefore.map((row) => [row.id, row.status, row.afterJson]));
    const linked = await db.select().from(schema.games).where(and(eq(schema.games.awayEntryId, greyEntry)));
    assert.equal(linked.length, 1);
  });

  test(`a «read again» not carried out in ${REREAD_EXPIRY_DAYS} days is closed as outdated with a note, the protocol left as it is`, async () => {
    const game = await gameOf(recent.id!);
    const requestedAt = Date.now() - (REREAD_EXPIRY_DAYS + 1) * DAY;
    await db.update(schema.syncProposals).set({ status: "open", resolvedAt: null, afterJson: JSON.stringify({ opponentId: whiteOpponent, entryId: game.awayEntryId, requestedAt }) })
      .where(and(eq(schema.syncProposals.gameId, game.id), eq(schema.syncProposals.kind, "reread")));
    const eventsBefore = await eventsOf(recent.id!);
    await nextRun();
    await lastRunsSucceeded(1);
    const [row] = await db.select().from(schema.syncProposals).where(and(eq(schema.syncProposals.gameId, game.id), eq(schema.syncProposals.kind, "reread")));
    assert.deepEqual([row.status, row.message], ["outdated", REREAD_EXPIRED_MESSAGE]);
    assert.deepEqual(await eventsOf(recent.id!), eventsBefore);
  });
});
