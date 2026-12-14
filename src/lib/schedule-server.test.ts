import assert from "node:assert/strict";
import { after, before, describe, test } from "node:test";

import { eq } from "drizzle-orm";

import * as schema from "@/db/schema";
import { splitSchedule } from "@/lib/schedule";
import { FRIENDLY_LEAGUE, getCalendarCards, getGamesPageCards, getScheduleCards } from "@/lib/schedule-server";
import { insertDataset, type Dataset } from "../../test/dataset";
import { applySchema, db, insertEvent } from "../../test/db";

// The cards of /speles, /kalendars and the homepage block on the invented dataset: what is shown, which teams a game
// belongs to, and when a game becomes a result and an event becomes past (plan §6, required change 11).

const at = { createdAt: Date.UTC(2026, 0, 1) };
/** The dataset's home win starts on 9 May 2026 at 11:00 in Riga, which is 08:00 UTC in summer time. */
const HOME_WIN_START = Date.UTC(2026, 4, 9, 8, 0);
const MINUTE = 60_000;
/** The system zone must not matter: Riga's own, one behind UTC and one far ahead. */
const SYSTEM_ZONES = ["Europe/Riga", "America/New_York", "Asia/Tokyo", "UTC"];

let data: Dataset;
const ids = {} as Record<"postponed" | "cancelled" | "technical" | "friendly" | "noTeam" | "event" | "inactiveTeam" | "inactiveGame", number>;
const originalZone = process.env.TZ;

async function cards(now: number) {
  return (await getScheduleCards(new Date(now))).entries;
}

function gameCard(entries: Awaited<ReturnType<typeof cards>>, id: number) {
  const entry = entries.find((candidate) => candidate.kind === "game" && candidate.game.id === id);
  return entry?.kind === "game" ? entry.game : undefined;
}

before(async () => {
  await applySchema();
  data = await insertDataset(db);
  const game = async (values: Partial<typeof schema.games.$inferInsert>) => (await db.insert(schema.games)
    .values({ homeEntryId: data.entries.first, awayOpponentId: data.opponents.paraugciems, venueId: data.venues.stadium, date: "2026-05-16", startTime: "11:00", ...at, ...values })
    .returning())[0].id;
  ids.postponed = await game({ status: "postponed" });
  ids.cancelled = await game({ status: "cancelled", startTime: "13:00" });
  ids.technical = await game({ status: "technical", startTime: "15:00", homeScore: 3, awayScore: 0 });

  const [friendlies] = await db.insert(schema.championships).values({ seasonId: data.seasons.football, name: "Draudzības spēles 2026", isFriendly: true, logoPhotoId: data.photos.leagueLogo, ...at }).returning();
  const [friendlyEntry] = await db.insert(schema.entries).values({ championshipId: friendlies.id, name: "AFA Olaine", ...at }).returning();
  await db.insert(schema.entryTeams).values({ entryId: friendlyEntry.id, teamId: data.teams.main });
  ids.friendly = await game({ homeEntryId: friendlyEntry.id, date: "2026-05-17" });

  // An entry linked to no team: its game is in the general list only.
  const [loneEntry] = await db.insert(schema.entries).values({ championshipId: data.championships.league, name: "AFA Olaine-3", ...at }).returning();
  ids.noTeam = await game({ homeEntryId: loneEntry.id, date: "2026-05-18" });

  const [inactiveTeam] = await db.insert(schema.teams).values({ sportId: data.sports.football, name: "U17", gender: "male", isActive: false, ...at }).returning();
  ids.inactiveTeam = inactiveTeam.id;
  const [inactiveEntry] = await db.insert(schema.entries).values({ championshipId: data.championships.league, name: "AFA Olaine U17", ...at }).returning();
  await db.insert(schema.entryTeams).values({ entryId: inactiveEntry.id, teamId: inactiveTeam.id });
  ids.inactiveGame = await game({ homeEntryId: inactiveEntry.id, date: "2026-05-19" });

  // 10 May 2026, 10:00–12:00 in Riga (UTC+3).
  ids.event = (await insertEvent({ title: "Turnīrs", date: "2026-05-10", startTime: "10:00", endTime: "12:00", venueId: data.venues.stadium }, [data.teams.footballU15])).id;
});

after(() => {
  if (originalZone === undefined) delete process.env.TZ;
  else process.env.TZ = originalZone;
});

test("an event card carries its venue's address, as a game card does", async () => {
  const event = (await cards(HOME_WIN_START)).find((entry) => entry.key === `event-${ids.event}`);
  assert.equal(event?.kind === "event" && event.event.address, "Parauga iela 1, Olaine");
});

describe("upcoming or a result, by Riga time (required change 11)", () => {
  test("a game moves to the results exactly at its start, whatever the system's time zone", async () => {
    for (const zone of SYSTEM_ZONES) {
      process.env.TZ = zone;
      const states = [];
      for (const now of [HOME_WIN_START - MINUTE, HOME_WIN_START, HOME_WIN_START + MINUTE]) {
        const entries = await cards(now);
        const { upcoming, past } = splitSchedule(entries);
        const key = `game-${data.games.homeWin}`;
        states.push([upcoming.some((entry) => entry.key === key), past.some((entry) => entry.key === key)]);
      }
      assert.deepEqual(states, [[true, false], [false, true], [false, true]], zone);
    }
  });

  test("an event becomes past at its end, not on the morning of its day", async () => {
    const eventEnd = Date.UTC(2026, 4, 10, 9, 0);
    for (const zone of SYSTEM_ZONES) {
      process.env.TZ = zone;
      const isPast = async (now: number) => splitSchedule(await cards(now)).past.some((entry) => entry.key === `event-${ids.event}`);
      assert.equal(await isPast(Date.UTC(2026, 4, 10, 6, 0)), false, `${zone}: the morning of its day`);
      assert.equal(await isPast(eventEnd - MINUTE), false, zone);
      assert.equal(await isPast(eventEnd), true, zone);
    }
  });
});

describe("game cards", () => {
  test("keep a postponed game upcoming and marked, past its date too; leave out cancelled games; mark a technical result", async () => {
    const entries = await cards(HOME_WIN_START);
    // 16 May 2026, 11:00 in Riga: before it, and after it has passed.
    const before = gameCard(entries, ids.postponed);
    assert.deepEqual(before && [before.isPostponed, before.isPast, before.isOverdue, before.day], [true, false, false, "16"]);
    const later = await cards(Date.UTC(2026, 5, 1));
    const after = gameCard(later, ids.postponed);
    assert.deepEqual(after && [after.isPostponed, after.isPast, after.isOverdue], [true, false, true]);
    assert.ok(splitSchedule(later).upcoming.some((entry) => entry.key === `game-${ids.postponed}`));
    assert.ok(!splitSchedule(later).past.some((entry) => entry.key === `game-${ids.postponed}`));
    assert.equal(gameCard(entries, ids.cancelled), undefined);
    const technical = gameCard(entries, ids.technical);
    assert.deepEqual(technical && [technical.isTechnical, technical.homeScore, technical.awayScore], [true, 3, 0]);
    assert.equal(gameCard(entries, data.games.homeWin)?.isTechnical, false);
  });

  test("show a game between two of our entries once, with the teams of both, our sides with the club crest", async () => {
    const entries = await cards(HOME_WIN_START);
    const derby = entries.filter((entry) => entry.key === `game-${data.games.derby}`);
    assert.equal(derby.length, 1);
    const game = gameCard(entries, data.games.derby);
    assert.deepEqual(game?.teams.map((team) => team.id), [data.teams.footballU15]);
    assert.deepEqual([game?.home.name, game?.home.logo, game?.away.name, game?.away.logo], ["AFA Olaine", "/hero-logo.png", "AFA Olaine-2", "/hero-logo.png"]);
  });

  test("name the championship with its logo, and a friendly as a friendly", async () => {
    const entries = await cards(HOME_WIN_START);
    const league = gameCard(entries, data.games.homeWin);
    assert.deepEqual([league?.league, league?.leagueLogoUrl, league?.venue, league?.venueAddress], ["Parauga līga U15", "/uploads/leagues/parauga-liga.png", "Olaines pilsētas stadions", "Parauga iela 1, Olaine"]);
    const friendly = gameCard(entries, ids.friendly);
    assert.deepEqual([friendly?.league, friendly?.leagueLogoUrl, friendly?.isMainTeam], [FRIENDLY_LEAGUE, null, true]);
  });

  test("keep a game of an entry without teams, belonging to no team", async () => {
    assert.deepEqual(gameCard(await cards(HOME_WIN_START), ids.noTeam)?.teams, []);
  });

  test("give the filter every team with its sport, the inactive one included but marked", async () => {
    const { teams } = await getScheduleCards(new Date(HOME_WIN_START));
    const u15 = teams.filter((team) => team.name === "U15").map((team) => [team.id, team.sport]);
    assert.deepEqual(u15, [[data.teams.footballU15, "Futbols"], [data.teams.futsalU15, "Futzāls"]]);
    assert.equal(teams.find((team) => team.id === ids.inactiveTeam)?.isActive, false);
    assert.deepEqual(gameCard(await cards(HOME_WIN_START), ids.inactiveGame)?.teams.map((team) => team.id), [ids.inactiveTeam]);
  });

  test("read nothing the public must not see: the admin's notes stay out of the cards", async () => {
    await db.update(schema.games).set({ notes: "Slepena piezīme" }).where(eq(schema.games.id, data.games.homeWin));
    assert.ok(!JSON.stringify(await cards(HOME_WIN_START)).includes("Slepena piezīme"));
  });
});

describe("the pages that load one year", () => {
  const now = new Date(Date.UTC(2027, 2, 1));
  let old: number;
  before(async () => {
    old = (await db.insert(schema.games)
      .values({ homeEntryId: data.entries.first, awayOpponentId: data.opponents.paraugciems, venueId: data.venues.stadium, date: "2024-06-01", startTime: "11:00", homeScore: 1, awayScore: 0, ...at })
      .returning())[0].id;
  });
  const gameIds = (entries: Awaited<ReturnType<typeof cards>>) => entries.flatMap((entry) => (entry.kind === "game" ? [entry.game.id] : []));

  test("/speles opens on the upcoming games, or the latest month without any, and loads a past year only when asked", async () => {
    const latest = await getGamesPageCards(now, null, null);
    assert.ok(latest.months.some((item) => item.month === "2024-06"), "the months list offers what is not loaded");
    assert.equal(latest.year, null);
    assert.ok(!gameIds(latest.entries).includes(old));
    const asked = await getGamesPageCards(now, null, "2024-06");
    assert.equal(asked.year, 2024);
    assert.ok(gameIds(asked.entries).includes(old) && !gameIds(asked.entries).includes(data.games.homeWin));
  });

  test("/kalendars loads the shown year, and its filter lists the same teams in any year", async () => {
    const earlier = await getCalendarCards(now, 2024);
    assert.deepEqual(gameIds(earlier.entries), [old]);
    const current = await getCalendarCards(now, 2026);
    assert.ok(!gameIds(current.entries).includes(old));
    assert.deepEqual(earlier.teamOptions, current.teamOptions);
    assert.deepEqual(earlier.months, current.months);
    assert.ok(current.months.some((item) => item.month === "2024-06"), "the picker offers what is not loaded");
  });
});

describe("a shootout", () => {
  test("reaches the public card in the order home, away, also when we are the away side", async () => {
    const [game] = await db.insert(schema.games).values({
      homeOpponentId: data.opponents.paraugciems, awayEntryId: data.entries.first, venueId: data.venues.stadium,
      date: "2026-05-23", startTime: "11:00", homeScore: 2, awayScore: 2, homePenalties: 3, awayPenalties: 4, ...at,
    }).returning();
    const card = gameCard(await cards(HOME_WIN_START), game.id);
    assert.deepEqual([card?.homeScore, card?.awayScore, card?.homePenalties, card?.awayPenalties], [2, 2, 3, 4]);
    await db.delete(schema.games).where(eq(schema.games.id, game.id));
  });
});
