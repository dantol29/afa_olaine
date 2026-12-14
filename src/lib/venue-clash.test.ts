import assert from "node:assert/strict";
import { describe, test } from "node:test";

import { bookingsAtVenue, clashDates, clashLevel, findVenueClashes, venueClashPairs, worstLevel, type PlannedBooking, type VenueBooking } from "./venue-clash";

// Venue records: one place is one record, whatever its spellings; two records with similar names are two places.
const STADIUM = { venueId: 1, location: "Olaines pilsētas stadions" };
const SPORTS_HALL = { venueId: 2, location: "Olaines sporta nams" };
const SIMILAR_STADIUM = { venueId: 3, location: "Olaines stadions" };

function plan(kind: PlannedBooking["kind"], startTime: string, endTime: string, overrides: Partial<PlannedBooking> = {}): PlannedBooking {
  return { kind, ...STADIUM, date: "2026-11-28", startTime, endTime, ...overrides };
}

function booked(key: string, kind: VenueBooking["kind"], startTime: string, endTime: string, overrides: Partial<VenueBooking> = {}): VenueBooking {
  return { key, title: key, venueId: STADIUM.venueId, ...plan(kind, startTime, endTime), ...overrides };
}

describe("clashLevel", () => {
  // Every pair is checked both ways round: the rule must not depend on which booking is the planned one.
  const cases: [string, PlannedBooking, PlannedBooking, "red" | "orange" | null][] = [
        ["game overlaps a game", plan("game", "12:00", "13:45"), plan("game", "13:00", "14:45"), "red"],
    ["game overlaps an event", plan("game", "12:00", "13:45"), plan("event", "10:00", "18:00"), "red"],
    ["event ends 20 min before a game", plan("event", "10:00", "11:40"), plan("game", "12:00", "13:45"), "red"],
    ["event ends 30 min before a game", plan("event", "10:00", "11:30"), plan("game", "12:00", "13:45"), null],
    ["event starts 29 min after a game", plan("game", "12:00", "13:45"), plan("event", "14:14", "15:30"), "red"],
    ["event starts 30 min after a game", plan("game", "12:00", "13:45"), plan("event", "14:15", "15:30"), null],
    ["two events overlap", plan("event", "10:00", "12:00"), plan("event", "11:00", "13:00"), "orange"],
    ["events back to back", plan("event", "17:00", "18:30"), plan("event", "18:30", "20:00"), null],
    ["same time, another venue", plan("game", "12:00", "13:45"), plan("event", "12:00", "13:30", SPORTS_HALL), null],
    ["same time, another day", plan("game", "12:00", "13:45"), plan("event", "12:00", "13:30", { date: "2026-11-29" }), null],
    // Required change 12: one venue record with another spelling clashes; another record with a similar name does not.
    ["one venue written differently", plan("game", "12:00", "13:45"), plan("event", "12:00", "13:30", { location: "Stadions Olainē" }), "red"],
    ["another venue with a similar name", plan("game", "12:00", "13:45"), plan("event", "12:00", "13:30", SIMILAR_STADIUM), null],
    ["the same name but no venue record yet", plan("game", "12:00", "13:45", { venueId: null }), plan("event", "12:00", "13:30"), null],
    ["end not after start", plan("event", "12:00", "12:00"), plan("game", "12:00", "13:45"), null],
    ["game just after midnight, event late the day before", plan("event", "22:00", "23:50", { date: "2026-11-27" }), plan("game", "00:10", "01:00"), "red"],
    ["multi-day event over a game", plan("event", "10:00", "18:00", { date: "2026-11-27", endDate: "2026-11-29" }), plan("game", "12:00", "13:45"), "red"],
  ];
  for (const [name, first, second, expected] of cases) {
    test(name, () => {
      assert.equal(clashLevel(first, second), expected);
      assert.equal(clashLevel(second, first), expected);
    });
  }
});

test("findVenueClashes lists red first, then by start, and worstLevel sums them up", () => {
  const bookings = [
    booked("event-1", "event", "16:00", "17:30"),
    booked("game-2", "game", "18:00", "19:45"),
    booked("event-3", "event", "17:00", "18:00"),
    booked("event-4", "event", "17:00", "18:00", SPORTS_HALL),
  ];
  const clashes = findVenueClashes(plan("event", "17:00", "18:30"), bookings);
  assert.deepEqual(
    clashes.map((clash) => [clash.booking.key, clash.level]),
    [["game-2", "red"], ["event-1", "orange"], ["event-3", "orange"]],
  );
  assert.equal(worstLevel(clashes), "red");
  assert.equal(worstLevel(clashes.filter((clash) => clash.level === "orange")), "orange");
  assert.equal(worstLevel([]), null);
});

test("venueClashPairs lists only red pairs, earlier booking first", () => {
  const pairs = venueClashPairs([
    booked("event-1", "event", "17:00", "18:30"),
    booked("event-2", "event", "18:00", "19:30"),
    booked("game-3", "game", "12:00", "13:45"),
    booked("event-4", "event", "10:00", "11:40"),
    booked("game-5", "game", "20:00", "21:45", { date: "2026-11-29" }),
    booked("event-6", "event", "20:30", "21:30", { date: "2026-11-29" }),
  ]);
  assert.deepEqual(
    pairs.map((pair) => [pair.level, pair.first.key, pair.second.key]),
    [
      ["red", "event-4", "game-3"],
      ["red", "game-5", "event-6"],
    ],
  );
});

describe("clashDates", () => {
  test("a game inside a three-day event clashes on the game's day only", () => {
    const camp = plan("event", "10:00", "16:00", { date: "2026-12-05", endDate: "2026-12-07" });
    const game = plan("game", "14:00", "16:00", { date: "2026-12-06" });
    assert.deepEqual(clashDates(camp, game), ["2026-12-06"]);
    assert.deepEqual(clashDates(game, camp), ["2026-12-06"]);
  });

  test("bookings that only come too close clash on the day of the gap", () => {
    assert.deepEqual(clashDates(plan("event", "10:00", "11:40"), plan("game", "12:00", "13:45")), ["2026-11-28"]);
  });

  test("a gap over midnight covers both days", () => {
    const lateGame = plan("game", "22:00", "23:50");
    const earlyEvent = plan("event", "00:10", "02:00", { date: "2026-11-29" });
    assert.deepEqual(clashDates(lateGame, earlyEvent), ["2026-11-28", "2026-11-29"]);
  });

  test("two multi-day bookings clash on the days they share", () => {
    const tournament = plan("game", "09:00", "18:00", { date: "2026-12-05", endDate: "2026-12-06" });
    const camp = plan("event", "10:00", "16:00", { date: "2026-12-06", endDate: "2026-12-08" });
    assert.deepEqual(clashDates(tournament, camp), ["2026-12-06"]);
  });

  test("no clash, no days", () => {
    assert.deepEqual(clashDates(plan("event", "10:00", "11:30"), plan("game", "12:00", "13:45")), []);
  });
});

describe("bookingsAtVenue (the venue's load list)", () => {
  test("a game and an event of one venue record are listed whatever their names say; a similar name is another venue", () => {
    const bookings = [
      booked("game-1", "game", "10:00", "11:25", { location: "Olaines pilsētas stadions" }),
      booked("event-1", "event", "10:30", "12:00", { location: "olaines stadions." }),
      booked("event-2", "event", "10:30", "12:00", { ...SIMILAR_STADIUM }),
    ];
    assert.deepEqual(bookingsAtVenue(plan("game", "10:00", "11:25"), bookings).map((booking) => booking.key), ["game-1", "event-1"]);
    assert.deepEqual(bookingsAtVenue(plan("event", "10:00", "11:25", { ...SIMILAR_STADIUM }), bookings).map((booking) => booking.key), ["event-2"]);
  });

  test("a venue that is not picked yet has no load", () => {
    assert.deepEqual(bookingsAtVenue({ venueId: null }, [booked("game-1", "game", "10:00", "11:00")]), []);
  });
});

test("clashDates names every day of the longest event that can be saved, and no more than that of a longer one", () => {
  const year = plan("event", "10:00", "16:00", { date: "2027-03-01", endDate: "2028-03-01" });
  assert.equal(clashDates(year, year).length, 367);
  assert.equal(clashDates(year, year).at(-1), "2028-03-01");
  const endless = { ...year, endDate: "9999-12-31" };
  assert.equal(clashDates(endless, endless).length, 367);
});
