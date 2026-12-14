import assert from "node:assert/strict";
import { before, describe, test } from "node:test";

import * as schema from "@/db/schema";
import { getScheduleForRange, toDateKey, type CalendarEvent } from "@/lib/calendar";
import { loadVenueBookings } from "@/lib/venue-bookings";
import { insertDataset, type Dataset } from "../../test/dataset";
import { applySchema, db, insertEvent, insertTeam } from "../../test/db";

// In 2026 Riga moves to summer time (UTC+3) at 03:00 on 29 March and back to UTC+2 at 04:00 on 25 October.
const SPRING_DAY = "2026-03-29";
const AUTUMN_DAY = "2026-10-25";
const at = { createdAt: Date.UTC(2026, 0, 1) };

let data: Dataset;
let schedule: CalendarEvent[];
let u9: number;
const games = {} as Record<"sameStart" | "midnight" | "postponed" | "cancelled", number>;

function find(title: string) {
  const item = schedule.find((event) => event.title === title);
  assert.ok(item, `${title} is in the schedule`);
  return item;
}

function startOf(title: string) {
  return find(title).start.toISOString();
}

async function insertGame(values: Partial<typeof schema.games.$inferInsert>): Promise<number> {
  const [game] = await db.insert(schema.games)
    .values({ homeEntryId: data.entries.first, awayOpponentId: data.opponents.paraugciems, venueId: data.venues.stadium, date: "2026-05-10", startTime: "10:00", ...at, ...values })
    .returning();
  return game.id;
}

before(async () => {
  await applySchema();
  data = await insertDataset(db);
  u9 = (await insertTeam({ name: "U9", sort: 5 })).id;
  for (const [date, time] of [
    ["2026-03-28", "12:00"], [SPRING_DAY, "00:30"], [SPRING_DAY, "02:30"], [SPRING_DAY, "03:30"], [SPRING_DAY, "12:00"],
    ["2026-10-24", "12:00"], [AUTUMN_DAY, "01:30"], [AUTUMN_DAY, "03:30"], [AUTUMN_DAY, "12:00"], [AUTUMN_DAY, "23:30"],
  ]) {
    await insertEvent({ title: `${date} ${time}`, date, startTime: time, endTime: "23:59" });
  }

  // A game and an event starting at the same moment, the game inserted first.
  games.sameStart = await insertGame({ endTime: "11:00" });
  await insertEvent({ title: "Sapulce", date: "2026-05-10", startTime: "10:00", endTime: "11:00", venueId: data.venues.stadium }, [u9]);
  games.midnight = await insertGame({ date: "2026-07-31", startTime: "23:00" });
  games.postponed = await insertGame({ date: "2026-05-10", startTime: "15:00", status: "postponed" });
  games.cancelled = await insertGame({ date: "2026-05-10", startTime: "17:00", status: "cancelled" });
  await insertEvent({ title: "Ārpus diapazona", date: "2026-12-01", startTime: "10:00", endTime: "11:00" });

  schedule = await getScheduleForRange(new Date("2026-03-01T12:00:00Z"), new Date("2026-11-01T12:00:00Z"));
});

describe("Riga wall-clock times", () => {
  test("use UTC+2 before and UTC+3 after the spring change", () => {
    assert.equal(startOf("2026-03-28 12:00"), "2026-03-28T10:00:00.000Z");
    assert.equal(startOf(`${SPRING_DAY} 12:00`), "2026-03-29T09:00:00.000Z");
  });

  test("use UTC+3 before and UTC+2 after the autumn change", () => {
    assert.equal(startOf("2026-10-24 12:00"), "2026-10-24T09:00:00.000Z");
    assert.equal(startOf(`${AUTUMN_DAY} 12:00`), "2026-10-25T10:00:00.000Z");
    assert.equal(startOf(`${AUTUMN_DAY} 23:30`), "2026-10-25T21:30:00.000Z");
  });

  test("are exact at night on the change days too", () => {
    assert.equal(startOf(`${SPRING_DAY} 00:30`), "2026-03-28T22:30:00.000Z");
    assert.equal(startOf(`${SPRING_DAY} 02:30`), "2026-03-29T00:30:00.000Z");
    assert.equal(startOf(`${AUTUMN_DAY} 01:30`), "2026-10-24T22:30:00.000Z");
    assert.equal(find(`${AUTUMN_DAY} 01:30`).timeLabel, "01:30");
  });

  test("move a time skipped in spring one hour forward and pick the later of a repeated autumn hour", () => {
    assert.equal(find(`${SPRING_DAY} 03:30`).timeLabel, "04:30");
    assert.equal(startOf(`${AUTUMN_DAY} 03:30`), "2026-10-25T01:30:00.000Z");
  });

  test("keep dateKey equal to the stored date and to the Riga date of the start", () => {
    for (const event of schedule) {
      assert.equal(event.dateKey, toDateKey(event.start), event.uid);
      if (event.eventType === "other" && /^\d{4}-\d{2}-\d{2} /.test(event.title)) {
        assert.equal(event.dateKey, event.title.slice(0, 10), event.uid);
      }
    }
  });
});

describe("getScheduleForRange", () => {
  test("sorts by start and keeps event, game order for equal starts", () => {
    const sameDay = schedule.filter((event) => event.dateKey === "2026-05-10");
    assert.deepEqual(sameDay.map((event) => [event.eventType, event.team, event.timeLabel]), [
      ["other", "U9", "10:00"],
      ["game", "U15", "10:00"],
      ["game", "U15", "15:00"],
    ]);
    const starts = schedule.map((event) => event.start.getTime());
    assert.deepEqual(starts, [...starts].sort((a, b) => a - b));
  });

  test("gives each entry its teams by id, and a game between two of our entries once with the teams of both", () => {
    assert.deepEqual(schedule.find((event) => event.title === "Sapulce")?.teamIds, [u9]);
    const derby = schedule.filter((event) => event.uid === `game-${data.games.derby}`);
    assert.equal(derby.length, 1);
    assert.deepEqual(derby[0].teamIds, [data.teams.footballU15]);
    assert.equal(derby[0].title, "AFA Olaine – AFA Olaine-2");
  });

  test("takes the location and venue record from the venue", () => {
    const game = schedule.find((event) => event.uid === `game-${games.sameStart}`);
    assert.equal(game?.location, "Olaines pilsētas stadions");
    assert.equal(game?.venueId, data.venues.stadium);
  });

  test("ends a game by the rule: the known end, else the regulation (2 × 35 + 15)", () => {
    assert.equal(schedule.find((event) => event.uid === `game-${games.sameStart}`)?.end.toISOString(), "2026-05-10T08:00:00.000Z");
    // 2026-05-09 11:00 in Riga (UTC+3) plus 85 minutes.
    assert.equal(schedule.find((event) => event.uid === `game-${data.games.homeWin}`)?.end.toISOString(), "2026-05-09T09:25:00.000Z");
  });

  test("has a postponed game marked, leaves out cancelled games, and has no trainings", () => {
    const uids = schedule.map((event) => event.uid);
    assert.equal(schedule.find((event) => event.uid === `game-${games.postponed}`)?.isPostponed, true);
    assert.equal(schedule.find((event) => event.uid === `game-${games.sameStart}`)?.isPostponed, false);
    assert.ok(!uids.includes(`game-${games.cancelled}`));
    assert.ok(uids.every((uid) => /^(game|event)-\d+$/.test(uid)));
  });

  test("leaves out items outside the date range", () => {
    assert.equal(schedule.some((event) => event.title === "Ārpus diapazona"), false);
  });

  test("keeps a game that started the evening before and runs past midnight into the first day (required change 1)", async () => {
    const nextDay = await getScheduleForRange(new Date("2026-08-01T09:00:00Z"), new Date("2026-08-01T09:00:00Z"));
    const game = nextDay.find((event) => event.uid === `game-${games.midnight}`);
    assert.ok(game, "the game of 31 July 23:00 is on 1 August too");
    assert.equal(game.end.toISOString(), "2026-07-31T21:25:00.000Z");
    const dayAfter = await getScheduleForRange(new Date("2026-08-02T09:00:00Z"), new Date("2026-08-02T09:00:00Z"));
    assert.equal(dayAfter.some((event) => event.uid === `game-${games.midnight}`), false);
  });
});

describe("venue occupancy (required changes 1 and 12)", () => {
  test("a game past midnight takes its venue until its end on the next day, under its venue record", async () => {
    const bookings = await loadVenueBookings("2026-08-01", "2026-08-01");
    const game = bookings.find((booking) => booking.key === `game-${games.midnight}`);
    assert.deepEqual(game && { date: game.date, startTime: game.startTime, endDate: game.endDate, endTime: game.endTime, venueId: game.venueId }, {
      date: "2026-07-31", startTime: "23:00", endDate: "2026-08-01", endTime: "00:25", venueId: data.venues.stadium,
    });
  });

  test("a cancelled or postponed game takes no venue time", async () => {
    const keys = (await loadVenueBookings("2026-05-10", "2026-05-10")).map((booking) => booking.key);
    assert.ok(keys.includes(`game-${games.sameStart}`));
    assert.ok(!keys.includes(`game-${games.postponed}`));
    assert.ok(!keys.includes(`game-${games.cancelled}`));
  });
});
