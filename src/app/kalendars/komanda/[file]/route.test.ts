import assert from "node:assert/strict";
import { before, describe, test } from "node:test";

import * as schema from "@/db/schema";
import { toDateKey } from "@/lib/calendar";
import { icalTime } from "@/lib/ical";
import { rigaWallClockToUtc } from "@/lib/riga-time";
import { insertDataset, type Dataset } from "../../../../../test/dataset";
import { applySchema, db, insertEvent, insertVenue } from "../../../../../test/db";
import { GET } from "./route";

// Requirement 3 (.ics) on the invented dataset: concrete UIDs of a game and an event; another team's game absent; a
// game between two of our entries once; a game past midnight; a known end instead of the calculated one; a game
// postponed one present and marked, a cancelled one absent; no trainings; an event of no team in every feed; an inactive
// team's feed still works.

const MS_PER_DAY = 24 * 60 * 60 * 1000;
const at = { createdAt: Date.UTC(2026, 0, 1) };
/** SITE_URL in test/setup.ts. */
const DOMAIN = "localhost";

let data: Dataset;
const ids = {} as Record<"known" | "derby" | "crossTeam" | "ownRegulation" | "midnight" | "calculated" | "futsal" | "postponed" | "cancelled" | "technical" | "inactive" | "event" | "futsalEvent" | "inactiveTeam", number>;
const days: string[] = [];

function utc(date: string, time: string): string {
  const [year, month, day] = date.split("-").map(Number);
  const [hour, minute] = time.split(":").map(Number);
  return icalTime(rigaWallClockToUtc(year, month, day, hour, minute));
}

async function feedOf(teamId: number): Promise<string> {
  const response = await GET(new Request("http://localhost"), { params: Promise.resolve({ file: `${teamId}.ics` }) });
  assert.equal(response.status, 200);
  return response.text();
}

/** The VEVENT block of a UID, or undefined. */
function eventBlock(feed: string, uid: string): string | undefined {
  return feed.split("BEGIN:VEVENT").slice(1).find((block) => block.includes(`UID:${uid}@${DOMAIN}\r\n`));
}

async function insertGame(values: Partial<typeof schema.games.$inferInsert>): Promise<number> {
  const [game] = await db.insert(schema.games).values({
    homeEntryId: data.entries.first,
    awayOpponentId: data.opponents.paraugciems,
    venueId: data.venues.stadium,
    date: days[0],
    startTime: "10:00",
    ...at,
    ...values,
  }).returning();
  return game.id;
}

before(async () => {
  await applySchema();
  data = await insertDataset(db);
  // Dates a few days ahead, so they stay inside the feed's window whenever the test runs.
  for (let offset = 3; offset <= 10; offset++) days.push(toDateKey(new Date(Date.now() + offset * MS_PER_DAY)));

  // The dataset's championship plays 2 × 35 minutes: 85 minutes with the break.
  ids.known = await insertGame({ date: days[0], startTime: "10:00", endTime: "11:05" });
  ids.calculated = await insertGame({ date: days[0], startTime: "14:00" });
  ids.derby = await insertGame({ awayOpponentId: null, awayEntryId: data.entries.second, date: days[1], startTime: "12:00" });
  ids.midnight = await insertGame({ date: days[2], startTime: "23:30", endTime: "01:00" });
  // The game's own regulation (2 × 40 + 15) wins over the championship's.
  ids.ownRegulation = await insertGame({ date: days[4], startTime: "15:00", periods: 2, periodMinutes: 40 });
  // Our entry of the main team plays our U15 entry: one game, in both teams' feeds.
  const [mainEntry] = await db.insert(schema.entries).values({ championshipId: data.championships.league, name: "AFA Olaine pamatsastāvs", ...at }).returning();
  await db.insert(schema.entryTeams).values({ entryId: mainEntry.id, teamId: data.teams.main });
  ids.crossTeam = await insertGame({ homeEntryId: mainEntry.id, awayOpponentId: null, awayEntryId: data.entries.first, date: days[1], startTime: "15:00" });
  ids.postponed = await insertGame({ date: days[3], startTime: "11:00", status: "postponed" });
  ids.cancelled = await insertGame({ date: days[3], startTime: "15:00", status: "cancelled" });
  ids.technical = await insertGame({ date: days[4], startTime: "11:00", status: "technical", homeScore: 3, awayScore: 0 });

  // Another team's game: the futsal U15, which has the same name as the football U15.
  const [futsalLeague] = await db.insert(schema.championships).values({ seasonId: data.seasons.futsal, name: "Parauga futzāla līga", ...at }).returning();
  const [futsalEntry] = await db.insert(schema.entries).values({ championshipId: futsalLeague.id, name: "AFA Olaine", ...at }).returning();
  await db.insert(schema.entryTeams).values({ entryId: futsalEntry.id, teamId: data.teams.futsalU15 });
  const [futsalOpponent] = await db.insert(schema.opponents).values({ sportId: data.sports.futsal, name: "FK Parauga zāle", ...at }).returning();
  ids.futsal = await insertGame({ homeEntryId: futsalEntry.id, awayOpponentId: futsalOpponent.id, date: days[1], startTime: "18:00" });

  // An inactive team with its own entry and game.
  const [inactiveTeam] = await db.insert(schema.teams).values({ sportId: data.sports.football, name: "U17", gender: "male", isActive: false, ...at }).returning();
  ids.inactiveTeam = inactiveTeam.id;
  const [inactiveEntry] = await db.insert(schema.entries).values({ championshipId: data.championships.league, name: "AFA Olaine U17", ...at }).returning();
  await db.insert(schema.entryTeams).values({ entryId: inactiveEntry.id, teamId: inactiveTeam.id });
  ids.inactive = await insertGame({ homeEntryId: inactiveEntry.id, date: days[5], startTime: "13:00" });

  ids.event = (await insertEvent({ title: "U15 turnīrs", date: days[2], startTime: "09:00", endTime: "15:00", venueId: data.venues.stadium }, [data.teams.footballU15])).id;
  ids.futsalEvent = (await insertEvent({ title: "Futzāla nometne", date: days[2] }, [data.teams.futsalU15])).id;
});

describe("team calendar feed (requirement 3)", () => {
  test("has the team's game and event under their concrete UIDs, with the venue and its address as the location", async () => {
    // Unfolded: a long LOCATION line continues on the next one.
    const feed = (await feedOf(data.teams.footballU15)).replaceAll("\r\n ", "");
    const game = eventBlock(feed, `game-${ids.known}`);
    assert.ok(game, "the game is in the feed");
    assert.match(game, /SUMMARY:AFA Olaine – FK Paraugciems\r\n/);
    assert.ok(game.includes("LOCATION:Olaines pilsētas stadions\\, Parauga iela 1\\, Olaine\r\n"), game);
    const event = eventBlock(feed, `event-${ids.event}`);
    assert.ok(event, "the event is in the feed");
    assert.match(event, /SUMMARY:U15 turnīrs\r\n/);
    assert.match(event, new RegExp(`DTSTART:${utc(days[2], "09:00")}\r\nDTEND:${utc(days[2], "15:00")}\r\n`));
  });

  test("names a venue without an address by its name alone", async () => {
    const venue = await insertVenue({ name: "Parauga zāle" });
    const id = (await insertEvent({ title: "Sapulce zālē", date: days[6], venueId: venue.id }, [data.teams.footballU15])).id;
    assert.match(eventBlock(await feedOf(data.teams.footballU15), `event-${id}`) ?? "", /LOCATION:Parauga zāle\r\n/);
  });

  test("leaves out another team's game and event, even of a team with the same name", async () => {
    const feed = await feedOf(data.teams.footballU15);
    assert.equal(eventBlock(feed, `game-${ids.futsal}`), undefined);
    assert.equal(eventBlock(feed, `event-${ids.futsalEvent}`), undefined);
    assert.equal(eventBlock(feed, `game-${ids.inactive}`), undefined);
    const futsalFeed = await feedOf(data.teams.futsalU15);
    assert.ok(eventBlock(futsalFeed, `game-${ids.futsal}`));
    assert.equal(eventBlock(futsalFeed, `game-${ids.known}`), undefined);
  });

  test("has an event of no team in every team's feed", async () => {
    const own = (await insertEvent({ title: "Kluba svētki", date: days[6] })).id;
    for (const teamId of [data.teams.footballU15, data.teams.main, data.teams.futsalU15, ids.inactiveTeam]) {
      assert.ok(eventBlock(await feedOf(teamId), `event-${own}`), String(teamId));
    }
  });

  test("has a game between two of our entries once", async () => {
    const feed = await feedOf(data.teams.footballU15);
    assert.equal(feed.split(`UID:game-${ids.derby}@${DOMAIN}`).length - 1, 1);
    assert.match(eventBlock(feed, `game-${ids.derby}`) ?? "", /SUMMARY:AFA Olaine – AFA Olaine-2\r\n/);
  });

  test("has a game between entries of two of our teams in each team's feed, once", async () => {
    for (const teamId of [data.teams.footballU15, data.teams.main]) {
      const feed = await feedOf(teamId);
      assert.equal(feed.split(`UID:game-${ids.crossTeam}@${DOMAIN}`).length - 1, 1, String(teamId));
    }
  });

  test("ends a game past midnight on the next day (DTEND after DTSTART)", async () => {
    const block = eventBlock(await feedOf(data.teams.footballU15), `game-${ids.midnight}`) ?? "";
    const nextDay = toDateKey(new Date(Date.parse(`${days[2]}T12:00:00Z`) + MS_PER_DAY));
    assert.match(block, new RegExp(`DTSTART:${utc(days[2], "23:30")}\r\nDTEND:${utc(nextDay, "01:00")}\r\n`));
    const [start, end] = [/DTSTART:(\S+)/.exec(block)?.[1] ?? "", /DTEND:(\S+)/.exec(block)?.[1] ?? ""];
    assert.ok(end > start);
  });

  // Required change 1: the known end, else the game's regulation, else the championship's, else 90 minutes.
  test("uses a known end instead of the calculated one, then the game's, the championship's regulation or 90 minutes", async () => {
    const feed = await feedOf(data.teams.footballU15);
    assert.match(eventBlock(feed, `game-${ids.known}`) ?? "", new RegExp(`DTEND:${utc(days[0], "11:05")}\r\n`));
    assert.match(eventBlock(feed, `game-${ids.ownRegulation}`) ?? "", new RegExp(`DTEND:${utc(days[4], "16:35")}\r\n`));
    assert.match(eventBlock(feed, `game-${ids.calculated}`) ?? "", new RegExp(`DTEND:${utc(days[0], "15:25")}\r\n`));
    // The futsal championship has no regulation.
    assert.match(eventBlock(await feedOf(data.teams.futsalU15), `game-${ids.futsal}`) ?? "", new RegExp(`DTEND:${utc(days[1], "19:30")}\r\n`));
  });

  test("marks a postponed game and does not book its time; leaves out a cancelled game; keeps a technical result", async () => {
    const feed = await feedOf(data.teams.footballU15);
    const postponed = eventBlock(feed, `game-${ids.postponed}`) ?? "";
    assert.match(postponed, /SUMMARY:PĀRCELTA: AFA Olaine – FK Paraugciems\r\nSTATUS:TENTATIVE\r\nTRANSP:TRANSPARENT\r\n/);
    assert.match(postponed, new RegExp(`DTSTART:${utc(days[3], "11:00")}\r\n`));
    assert.doesNotMatch(eventBlock(feed, `game-${ids.technical}`) ?? "", /STATUS:|TRANSP:/);
    assert.equal(eventBlock(feed, `game-${ids.cancelled}`), undefined);
    assert.ok(eventBlock(feed, `game-${ids.technical}`));
  });

  test("has only games and events: no trainings", async () => {
    const feed = await feedOf(data.teams.footballU15);
    const uids = [...feed.matchAll(/UID:([a-z]+)-\d+@/g)].map((match) => match[1]);
    assert.ok(uids.length > 0);
    assert.deepEqual([...new Set(uids)].sort(), ["event", "game"]);
    assert.ok(!/trenin|training/i.test(feed));
  });

  test("an inactive team's feed still works and has its games", async () => {
    const feed = await feedOf(ids.inactiveTeam);
    assert.ok(eventBlock(feed, `game-${ids.inactive}`));
    assert.match(feed, /X-WR-CALNAME:AFA Olaine U17\r\n/);
  });

  test("an unknown team or file name is not found", async () => {
    for (const file of ["999999.ics", "abc.ics", `${data.teams.footballU15}.txt`]) {
      const response = await GET(new Request("http://localhost"), { params: Promise.resolve({ file }) });
      assert.equal(response.status, 404, file);
    }
  });
});
