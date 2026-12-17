import assert from "node:assert/strict";
import { before, describe, test } from "node:test";

import { eq } from "drizzle-orm";

import * as schema from "@/db/schema";
import { formatFullDate } from "@/lib/date-display";
import { loadGameCard } from "@/lib/admin-games-data";
import { loadRecordHistory } from "@/lib/admin-record-history";
import { toDateKey } from "@/lib/calendar";
import { icalTime } from "@/lib/ical";
import { loadPlayerProfile } from "@/lib/public-profile-data";
import { rigaWallClockToUtc } from "@/lib/riga-time";
import { loadVenueBookings } from "@/lib/venue-bookings";

import { journalMark, journalSince, journalSummary } from "../../../../../test/admin-content";
import { applySchema, db, insertEvent, insertVenue, TEST_ADMIN_ID, insertTestAdmin } from "../../../../../test/db";
import { type Dataset, insertDataset } from "../../../../../test/dataset";
import { formData } from "../../../../../test/form";
import { GET as teamFeed } from "../../../kalendars/komanda/[file]/route";
import { saveChampionship } from "../cempionati/championship-writes";
import { createFriendlyEntry, deleteGame, gameVersion, NO_REREAD_SOURCE_TEXT, NOT_STARTED_TEXT, orderProtocolReread, saveGame, saveQuickScore } from "./game-writes";
import { saveGameEvent, saveLineupRow } from "../../../../../test/admin-rows";

// The game's header on made-up data: what a manual game needs, what the form refuses, the date kept as ISO, an entry
// made on the spot for a friendly, the actual end in the calendar feed and the venue's load, a game and an event at
// one venue, and the journal of create, edit and delete.

let data: Dataset;
const afterCommit = () => {};
const by = { userId: TEST_ADMIN_ID, afterCommit };
const MS_PER_DAY = 24 * 60 * 60 * 1000;
/** Dates a few days ahead, so a game stays inside the calendar feed's window whenever the test runs. */
const days: string[] = [];
const STADIUM = "Olaines pilsētas stadions";

before(async () => {
  await applySchema();
  await insertTestAdmin();
  data = await insertDataset(db);
  for (let offset = 20; offset < 40; offset++) days.push(toDateKey(new Date(Date.now() + offset * MS_PER_DAY)));
});

function gameFields(overrides: Record<string, string> = {}): Record<string, string> {
  return {
    championshipId: String(data.championships.league), homeKind: "entry", homeEntryId: String(data.entries.first),
    awayKind: "opponent", awayOpponentId: String(data.opponents.paraugciems), date: days[0], startTime: "12:00", venue: STADIUM,
    status: "normal", ...overrides,
  };
}

async function newGame(overrides: Record<string, string> = {}): Promise<number> {
  const result = await saveGame(null, formData(gameFields(overrides)), by);
  assert.ok("ok" in result, JSON.stringify(result));
  return result.ok.id;
}

async function gameRow(id: number) {
  const [row] = await db.select().from(schema.games).where(eq(schema.games.id, id));
  return row;
}

/** What the game's card holds when it is opened now: the version of the shown game beside the typed fields. */
async function cardFields(id: number, overrides: Record<string, string> = {}): Promise<Record<string, string>> {
  return gameFields({ version: gameVersion(await gameRow(id)), ...overrides });
}

function utc(date: string, time: string): string {
  const [year, month, day] = date.split("-").map(Number);
  const [hour, minute] = time.split(":").map(Number);
  return icalTime(rigaWallClockToUtc(year, month, day, hour, minute));
}

async function feedBlock(gameId: number): Promise<string> {
  const response = await teamFeed(new Request("http://localhost"), { params: Promise.resolve({ file: `${data.teams.footballU15}.ics` }) });
  const feed = await response.text();
  return feed.split("BEGIN:VEVENT").slice(1).find((block) => block.includes(`UID:game-${gameId}@`)) ?? "";
}

describe("manual game: create, edit, delete and the journal", () => {
  test("a game is created with its protocol, edited and deleted; every step is the admin's journal row, parts first on delete", async () => {
    const mark = await journalMark();
    const id = await newGame({ date: days[1], round: "7. kārta", homeScore: "1", awayScore: "0" });
    const player = data.players.namesakeOlder;
    const lineup = await saveLineupRow(id, formData({ side: "home", playerId: String(player), number: "9", isStarter: "1" }), by);
    assert.ok("ok" in lineup, JSON.stringify(lineup));
    const goal = await saveGameEvent(id, null, formData({ kind: "goal", side: "home", playerId: String(player), minute: "33" }), by);
    assert.ok("ok" in goal, JSON.stringify(goal));

    const edited = await saveGame(id, formData(await cardFields(id, { date: days[1], round: "7. kārta", homeScore: "2", awayScore: "0", attendance: "80" })), by);
    assert.ok("ok" in edited);
    const afterEdit = await journalSince(mark);
    assert.deepEqual(journalSummary(afterEdit), ["games create", "game_lineups create", "game_events create", "games update"]);
    assert.ok(afterEdit.every((row) => row.actor === "admin"));
    assert.deepEqual(afterEdit[3].after, { home_score: 2, attendance: 80 });

    const deleteMark = await journalMark();
    assert.ok("ok" in await deleteGame(id, by));
    assert.deepEqual(journalSummary(await journalSince(deleteMark)), ["game_events delete", "game_lineups delete", "games delete"]);
    // The card's Vēsture tab reads the same rows: the game's own and those of its parts, the deleted ones too.
    const history = await loadRecordHistory(schema.games, id);
    assert.deepEqual([...new Set(history.map((row) => row.table))].sort(), ["game_events", "game_lineups", "games"]);
    assert.equal((await db.select().from(schema.games).where(eq(schema.games.id, id))).length, 0);
    assert.equal(await db.$count(schema.gameEvents, eq(schema.gameEvents.gameId, id)), 0);
    assert.equal(await db.$count(schema.syncIgnoredGames), 0, "a game entered by hand is not remembered for the sync");
  });

  test("deleting a game that a source delivered works; the screen warns first (it has sources)", async () => {
    const id = await newGame({ date: days[2] });
    const [source] = await db.insert(schema.sources).values({ entryId: data.entries.first, type: "lff", createdAt: Date.now() }).returning();
    await db.insert(schema.gameSources).values({ gameId: id, sourceId: source.id, externalId: "9001", lastSeenAt: Date.now(), createdAt: Date.now() });
    assert.equal((await loadGameCard(id))?.sources.length, 1, "the card and the list warn from this");
    const mark = await journalMark();
    assert.ok("ok" in await deleteGame(id, by));
    assert.equal(await db.$count(schema.gameSources, eq(schema.gameSources.gameId, id)), 0);
    // Its number is remembered, so the sync does not create it again; a service row, not in the journal.
    const remembered = await db.select().from(schema.syncIgnoredGames).where(eq(schema.syncIgnoredGames.externalId, "9001"));
    assert.deepEqual(remembered.map((row) => [row.sourceType, row.label.startsWith(`${formatFullDate(days[2])} `)]), [["lff", true]]);
    assert.ok(!journalSummary(await journalSince(mark)).some((line) => line.startsWith("sync_ignored_games")));
  });
});

describe("the header's checks", () => {
  test("a date through the form is stored as ISO; another shape or a day that does not exist is refused", async () => {
    const id = await newGame({ date: days[3] });
    assert.equal((await gameRow(id)).date, days[3]);
    for (const date of ["09.05.2026", "2026-5-9", "2026-02-30", "2026-13-01", ""]) {
      const result = await saveGame(null, formData(gameFields({ date })), by);
      assert.ok("error" in result && /[Dd]atum/.test(result.error), `${date} -> ${JSON.stringify(result)}`);
    }
    const badTime = await saveGame(null, formData(gameFields({ date: days[3], startTime: "25:00" })), by);
    assert.ok("error" in badTime && /laik/.test(badTime.error));
  });

  test("each side is an entry or an opponent, at least one is ours, entries and opponents fit the championship", async () => {
    const twoOpponents = await saveGame(null, formData(gameFields({ homeKind: "opponent", homeOpponentId: String(data.opponents.paraugciems) })), by);
    assert.ok("error" in twoOpponents && /mūsu pieteikum/.test(twoOpponents.error));
    const sameEntry = await saveGame(null, formData(gameFields({ awayKind: "entry", awayEntryId: String(data.entries.first) })), by);
    assert.ok("error" in sameEntry && /viens un tas pats/.test(sameEntry.error));
    const futsalOpponent = await db.insert(schema.opponents).values({ sportId: data.sports.futsal, name: "FK Zāle", createdAt: Date.now() }).returning();
    const otherSport = await saveGame(null, formData(gameFields({ awayOpponentId: String(futsalOpponent[0].id) })), by);
    assert.ok("error" in otherSport && /sporta veida/.test(otherSport.error));
    const [other] = await db.insert(schema.championships).values({ seasonId: data.seasons.football, name: "Cits kauss", createdAt: Date.now() }).returning();
    const [otherEntry] = await db.insert(schema.entries).values({ championshipId: other.id, name: "AFA Olaine", createdAt: Date.now() }).returning();
    const wrongChampionship = await saveGame(null, formData(gameFields({ awayKind: "entry", awayEntryId: String(otherEntry.id) })), by);
    assert.ok("error" in wrongChampionship && /izvēlētajā čempionātā/.test(wrongChampionship.error));
  });

  test("scores, penalties and the format come as pairs; no database error reaches the form", async () => {
    const incomplete: Record<string, string>[] = [{ homeScore: "1" }, { homePenalties: "4" }, { periods: "2" }, { periodMinutes: "30" }, { playersPerSide: "6" }, { homeScore: "-1", awayScore: "0" }, { endTime: "12:00" }, { status: "won" }];
    for (const fields of incomplete) {
      const result = await saveGame(null, formData(gameFields({ date: days[4], ...fields })), by);
      assert.ok("error" in result, JSON.stringify(fields));
    }
    const ok = await saveGame(null, formData(gameFields({ date: days[4], homeScore: "2", awayScore: "2", homePenalties: "4", awayPenalties: "3", extraTime: "on", periods: "2", periodMinutes: "30", playersPerSide: "9" })), by);
    assert.ok("ok" in ok, JSON.stringify(ok));
    const row = await gameRow(ok.ok.id);
    assert.deepEqual([row.homePenalties, row.awayPenalties, row.extraTime, row.periods, row.periodMinutes, row.playersPerSide], [4, 3, true, 2, 30, 9]);
  });

  test("a side with our players in the protocol cannot be turned into an opponent", async () => {
    const id = await newGame({ date: days[5] });
    await saveLineupRow(id, formData({ side: "home", playerId: String(data.players.namesakeOlder) }), by);
    const refused = await saveGame(id, formData(await cardFields(id, { date: days[5], homeKind: "opponent", homeOpponentId: String(data.opponents.paraugciems), awayKind: "entry", awayEntryId: String(data.entries.second) })), by);
    assert.ok("error" in refused && /protokolā ir mūsu/.test(refused.error));
    assert.equal((await gameRow(id)).homeEntryId, data.entries.first);
  });
});

describe("friendly game without an entry", () => {
  test("the entry is made from the game form (name and teams), the game is then saved on it", async () => {
    const created = await saveChampionship(null, formData({ name: "Draudzības spēles 2026", seasonId: String(data.seasons.football), playersPerSide: "7", periods: "2", periodMinutes: "25", isFriendly: "on", isCurrent: "on" }), by);
    assert.ok("ok" in created);
    const championshipId = created.ok.id;
    const mark = await journalMark();
    const entry = await createFriendlyEntry(championshipId, formData({ name: "AFA Olaine U15", teamIds: [String(data.teams.footballU15)] }), by);
    assert.ok("ok" in entry, JSON.stringify(entry));
    assert.equal(entry.ok.name, "AFA Olaine U15");
    assert.deepEqual(journalSummary(await journalSince(mark)), ["entries create", "entry_teams create"]);

    const game = await saveGame(null, formData(gameFields({ championshipId: String(championshipId), homeEntryId: String(entry.ok.id), date: days[6] })), by);
    assert.ok("ok" in game, JSON.stringify(game));
    assert.equal((await gameRow(game.ok.id)).homeEntryId, entry.ok.id);
  });

  test("an entry is made on the spot only in a friendly championship", async () => {
    const refused = await createFriendlyEntry(data.championships.league, formData({ name: "Jauns pieteikums" }), by);
    assert.ok("error" in refused && /draudzības spēļu čempionātā/.test(refused.error));
    assert.equal(await db.$count(schema.entries, eq(schema.entries.name, "Jauns pieteikums")), 0);
  });
});

describe("a goal for a player outside the entry (friendly)", () => {
  test("it links to his record; the entry roster stays as it was; the goal is not in the overall statistics", async () => {
    const [friendly] = await db.insert(schema.championships).values({ seasonId: data.seasons.football, name: "Draudzības gads", isFriendly: true, createdAt: Date.now() }).returning();
    const [entry] = await db.insert(schema.entries).values({ championshipId: friendly.id, name: "AFA Olaine draudzības", createdAt: Date.now() }).returning();
    await db.insert(schema.entryRosters).values({ entryId: entry.id, playerId: data.players.goalkeeper, number: 1, createdAt: Date.now() });
    const id = await newGame({ championshipId: String(friendly.id), homeEntryId: String(entry.id), date: days[7] });
    const rosterBefore = await db.$count(schema.entryRosters, eq(schema.entryRosters.entryId, entry.id));
    const guest = data.players.senior;

    const outside = await saveGameEvent(id, null, formData({ kind: "goal", side: "home", playerId: String(guest), minute: "10" }), by);
    assert.ok("error" in outside && /Vispirms pievienojiet viņu spēles sastāvam/.test(outside.error));

    assert.ok("ok" in await saveLineupRow(id, formData({ side: "home", playerId: String(guest), number: "10" }), by));
    const goal = await saveGameEvent(id, null, formData({ kind: "goal", side: "home", playerId: String(guest), minute: "10" }), by);
    assert.ok("ok" in goal, JSON.stringify(goal));

    const [event] = await db.select().from(schema.gameEvents).where(eq(schema.gameEvents.id, goal.ok.id));
    assert.deepEqual([event.playerId, event.playerName], [guest, null]);
    assert.equal(await db.$count(schema.entryRosters, eq(schema.entryRosters.entryId, entry.id)), rosterBefore);
    assert.equal((await loadPlayerProfile(guest))?.goals, 0);
    // A goal of the same kind in a championship game counts: the profile is the player's, the friendly is left out.
    assert.equal((await loadPlayerProfile(data.players.namesakeOlder))?.goals, 2);
  });
});

describe("the actual end of a game", () => {
  test("a known end is in the calendar feed and in the venue's load; cleared, the calculated end comes back", async () => {
    const date = days[8];
    const id = await newGame({ date, startTime: "10:00", endTime: "11:20" });
    assert.equal((await gameRow(id)).endTime, "11:20");
    assert.match(await feedBlock(id), new RegExp(`DTSTART:${utc(date, "10:00")}\r\nDTEND:${utc(date, "11:20")}\r\n`));
    const booking = (await loadVenueBookings(date, date)).find((row) => row.key === `game-${id}`);
    assert.deepEqual([booking?.startTime, booking?.endTime], ["10:00", "11:20"]);

    assert.ok("ok" in await saveGame(id, formData(await cardFields(id, { date, startTime: "10:00", endTime: "" })), by));
    assert.equal((await gameRow(id)).endTime, null);
    // The championship plays 2 × 35 minutes with a break: 85 minutes.
    assert.match(await feedBlock(id), new RegExp(`DTSTART:${utc(date, "10:00")}\r\nDTEND:${utc(date, "11:25")}\r\n`));
    const calculated = (await loadVenueBookings(date, date)).find((row) => row.key === `game-${id}`);
    assert.equal(calculated?.endTime, "11:25");
  });

  test("an end that makes the game longer than six hours is a typing slip and is refused", async () => {
    const date = days[19];
    const slip = await saveGame(null, formData(gameFields({ date, startTime: "18:00", endTime: "17:50" })), by);
    assert.ok("error" in slip && /stundas pēc sākuma/.test(slip.error), JSON.stringify(slip));
    assert.ok("ok" in await saveGame(null, formData(gameFields({ date, startTime: "18:00", endTime: "23:59" })), by), "just under six hours is allowed");
  });

  test("an end earlier than the start is a game past midnight", async () => {
    const date = days[9];
    const id = await newGame({ date, startTime: "23:00", endTime: "00:30" });
    const next = toDateKey(new Date(Date.parse(`${date}T12:00:00Z`) + MS_PER_DAY));
    assert.match(await feedBlock(id), new RegExp(`DTEND:${utc(next, "00:30")}\r\n`));
  });
});

describe("a game and an event at one venue", () => {
  test("they overlap: refused with the event named, saved with \"saglabāt tik un tā\"; another venue with a similar name is free", async () => {
    const date = days[10];
    await insertEvent({ title: "Kluba sapulce", date, startTime: "12:30", endTime: "14:00", venueId: data.venues.stadium }, []);

    const refused = await saveGame(null, formData(gameFields({ date, startTime: "12:00" })), by);
    assert.ok("error" in refused && /Kluba sapulce/.test(refused.error));
    assert.deepEqual("clashes" in refused ? refused.clashes.map((clash) => [clash.kind, clash.title]) : [], [["event", "Kluba sapulce"]]);

    const anyway = await saveGame(null, formData(gameFields({ date, startTime: "12:00", saveAnyway: "on" })), by);
    assert.ok("ok" in anyway, JSON.stringify(anyway));

    const similar = await insertVenue({ name: "Olaines pilsētas stadions (rezerves laukums)" });
    const free = await saveGame(null, formData(gameFields({ date, startTime: "12:00", venue: similar.name })), by);
    assert.ok("ok" in free, JSON.stringify(free));
  });

  test("games of one championship follow each other freely but may not overlap; a cancelled game takes no time", async () => {
    const date = days[11];
    await newGame({ date, startTime: "10:00" });
    // The first ends at 11:25: 11:00 runs into it.
    const close = await saveGame(null, formData(gameFields({ date, startTime: "11:00", awayOpponentId: String(data.opponents.paraugciems) })), by);
    assert.ok("error" in close && "clashes" in close && close.clashes.length === 1);
    const cancelled = await saveGame(null, formData(gameFields({ date, startTime: "11:00", status: "cancelled" })), by);
    assert.ok("ok" in cancelled);
    // 11:30 needs no half-hour break after a game of the same championship.
    const later = await saveGame(null, formData(gameFields({ date, startTime: "11:30" })), by);
    assert.ok("ok" in later, JSON.stringify(later));
  });

  test("a game saved over a clash stays editable; moving its time into a clash asks again", async () => {
    const date = days[15];
    await insertEvent({ title: "Turnīrs", date, startTime: "12:00", endTime: "14:00", venueId: data.venues.stadium }, []);
    const id = await newGame({ date, startTime: "12:30", saveAnyway: "on" });
    const score = await saveGame(id, formData(await cardFields(id, { date, startTime: "12:30", homeScore: "1", awayScore: "0" })), by);
    assert.ok("ok" in score, JSON.stringify(score));
    const elsewhere = await saveGame(id, formData(await cardFields(id, { date, startTime: "13:00" })), by);
    assert.ok("error" in elsewhere && "clashes" in elsewhere && elsewhere.clashes.length === 1);
    const moved = await saveGame(id, formData(await cardFields(id, { date: days[16], startTime: "13:00" })), by);
    assert.ok("ok" in moved, JSON.stringify(moved));
  });

  test("editing a game does not clash with itself", async () => {
    const id = await newGame({ date: days[12], startTime: "10:00" });
    const again = await saveGame(id, formData(await cardFields(id, { date: days[12], startTime: "10:00", round: "2. kārta" })), by);
    assert.ok("ok" in again, JSON.stringify(again));
  });

  test("a new typed venue is created once and reused by its spelling", async () => {
    const before = await db.$count(schema.venues);
    const id = await newGame({ date: days[13], venue: "Jauns laukums" });
    assert.equal(await db.$count(schema.venues), before + 1);
    const again = await newGame({ date: days[14], venue: "jauns  laukums." });
    assert.equal((await gameRow(again)).venueId, (await gameRow(id)).venueId);
    assert.equal(await db.$count(schema.venues), before + 1);
  });
});

describe("a card shown before someone else changed the game is refused", () => {
  const CHANGED = /Spēle pa šo laiku ir mainīta\. Pārlādējiet lapu/;

  test("saving the attendance only does not wipe a score entered meanwhile", async () => {
    const date = toDateKey(new Date(Date.now() - MS_PER_DAY));
    const id = await newGame({ date, startTime: "08:00" });
    const card = await cardFields(id, { date, startTime: "08:00" });
    assert.ok("ok" in await saveQuickScore(id, formData({ homeScore: "3", awayScore: "2" }), by));
    const stale = await saveGame(id, formData({ ...card, attendance: "123" }), by);
    assert.ok("error" in stale && CHANGED.test(stale.error), JSON.stringify(stale));
    const row = await gameRow(id);
    assert.deepEqual([row.homeScore, row.awayScore, row.attendance], [3, 2, null]);
    // The reloaded card saves, and keeps the score it now shows.
    const reloaded = await saveGame(id, formData(await cardFields(id, { date, startTime: "08:00", homeScore: "3", awayScore: "2", attendance: "123" })), by);
    assert.ok("ok" in reloaded, JSON.stringify(reloaded));
    assert.deepEqual([(await gameRow(id)).homeScore, (await gameRow(id)).attendance], [3, 123]);
  });

  test("«Saglabāt tik un tā» after a venue clash does not pass a game changed meanwhile, and no card passes without its version", async () => {
    const date = days[17];
    await newGame({ date, startTime: "12:00" });
    const id = await newGame({ date: days[18], startTime: "12:00" });
    const card = await cardFields(id, { date, startTime: "12:00" });
    const clash = await saveGame(id, formData(card), by);
    assert.ok("error" in clash && /aizņemta/.test(clash.error), JSON.stringify(clash));
    await db.update(schema.games).set({ round: "9. kārta" }).where(eq(schema.games.id, id));
    for (const fields of [{ ...card, saveAnyway: "on" }, gameFields({ date, startTime: "12:00", saveAnyway: "on" })]) {
      const stale = await saveGame(id, formData(fields), by);
      assert.ok("error" in stale && CHANGED.test(stale.error) && !("clashes" in stale && stale.clashes.length > 0), JSON.stringify(stale));
    }
    assert.deepEqual([(await gameRow(id)).date, (await gameRow(id)).round], [days[18], "9. kārta"]);
    // The card opened again, with the version the page takes from loadGameCard, is saved over the clash.
    const reopened = gameVersion((await loadGameCard(id))!.game);
    const saved = await saveGame(id, formData({ ...card, version: reopened, round: "9. kārta", saveAnyway: "on" }), by);
    assert.ok("ok" in saved, JSON.stringify(saved));
    assert.equal((await gameRow(id)).date, date);
  });
});

describe("«Nolasīt protokolu vēlreiz»", () => {
  test("orders one «read again» for a played game with an enabled source, and refuses otherwise", async () => {
    const id = await newGame({ date: days[18], startTime: "18:30" });
    const later = Date.now() + 60 * MS_PER_DAY;
    assert.deepEqual(await orderProtocolReread(id, by), { error: NOT_STARTED_TEXT });
    assert.deepEqual(await orderProtocolReread(id, by, later), { error: NO_REREAD_SOURCE_TEXT });
    const [source] = await db.insert(schema.sources).values({ entryId: data.entries.first, type: "viola", isEnabled: true, createdAt: Date.now() }).returning();
    await db.insert(schema.gameSources).values({ gameId: id, sourceId: source.id, externalId: "9002", lastSeenAt: Date.now(), createdAt: Date.now() });
    for (let time = 0; time < 2; time++) assert.deepEqual(await orderProtocolReread(id, by, later), { ok: null });
    const orders = await db.select().from(schema.syncProposals).where(eq(schema.syncProposals.gameId, id));
    assert.deepEqual(orders.map((row) => [row.kind, row.status, row.sourceId, JSON.parse(row.afterJson!)]), [["reread", "open", source.id, { confirm: true, requestedAt: later }]]);
  });
});
