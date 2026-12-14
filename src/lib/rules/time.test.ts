import assert from "node:assert/strict";
import { afterEach, describe, test } from "node:test";

import { buildIcal } from "@/lib/ical";
import {
  calculatedGameMinutes,
  gameEnd,
  gameRegulation,
  gameSpan,
  hasEventEnded,
  hasGameStarted,
  isGamePlayed,
  isGameScheduled, isGameShown,
  rigaInstant,
  type TimedGame,
} from "@/lib/rules/time";
import { eventBooking, gameBooking, gamesWithoutScore, venueClashes } from "@/lib/rules/warnings";

const MINUTE_MS = 60_000;
const noRegulation = { periods: null, periodMinutes: null };

function timedGame(fields: Partial<TimedGame> = {}): TimedGame {
  return { date: "2026-05-10", startTime: "18:00", endTime: null, ...noRegulation, ...fields };
}

// Правка 1: the end of a game comes from one rule with four steps, and a game past midnight is not lost.
describe("end of a game (fix 1)", () => {
  test("a really known end wins over every regulation", () => {
    const game = timedGame({ endTime: "19:40", periods: 2, periodMinutes: 45 });
    assert.deepEqual(gameEnd(game, { periods: 2, periodMinutes: 20 }), { date: "2026-05-10", time: "19:40" });
  });

  test("the game's regulation: periods × minutes plus 15 minutes per break", () => {
    const game = timedGame({ periods: 2, periodMinutes: 20 });
    assert.equal(calculatedGameMinutes(game, { periods: 2, periodMinutes: 45 }), 55);
    assert.deepEqual(gameEnd(game, { periods: 2, periodMinutes: 45 }), { date: "2026-05-10", time: "18:55" });
  });

  test("the championship's regulation when the game has none", () => {
    assert.deepEqual(gameEnd(timedGame(), { periods: 2, periodMinutes: 45 }), { date: "2026-05-10", time: "19:45" });
    assert.equal(calculatedGameMinutes(noRegulation, { periods: 3, periodMinutes: 15 }), 75);
  });

  test("90 minutes when no regulation is known, or only half of one", () => {
    assert.deepEqual(gameEnd(timedGame(), null), { date: "2026-05-10", time: "19:30" });
    assert.deepEqual(gameEnd(timedGame(), { periods: 2, periodMinutes: null }), { date: "2026-05-10", time: "19:30" });
    assert.deepEqual(gameEnd(timedGame(), { periods: null, periodMinutes: 45 }), { date: "2026-05-10", time: "19:30" });
    assert.equal(gameRegulation(noRegulation, { periods: 2, periodMinutes: null }), null);
  });

  test("extra time is not added to the calendar length", () => {
    const withExtraTime = { ...timedGame({ periods: 2, periodMinutes: 45 }), extraTime: true };
    assert.deepEqual(gameEnd(withExtraTime, null), { date: "2026-05-10", time: "19:45" });
  });

  test("a malformed date gives an empty span instead of an exception", () => {
    const span = gameSpan(timedGame({ date: "10.05.2026" }), null);
    assert.ok(Number.isNaN(span.start.getTime()) && Number.isNaN(span.end.getTime()));
    assert.deepEqual(gameEnd(timedGame({ startTime: "late" }), null), { date: "2026-05-10", time: "late" });
  });

  test("a calculated end past midnight moves to the next day", () => {
    const game = timedGame({ date: "2026-12-31", startTime: "23:30" });
    assert.deepEqual(gameEnd(game, null), { date: "2027-01-01", time: "01:00" });
  });

  test("a known end earlier than the start is on the next day", () => {
    const game = timedGame({ date: "2026-05-10", startTime: "23:00", endTime: "00:40" });
    assert.deepEqual(gameEnd(game, null), { date: "2026-05-11", time: "00:40" });
  });

  test("a known end equal to the start is not a real end: the calculated one is used", () => {
    const game = timedGame({ endTime: "18:00" });
    assert.deepEqual(gameEnd(game, null), { date: "2026-05-10", time: "19:30" });
  });

  test("a game past midnight stays in the .ics feed with DTEND after DTSTART", () => {
    const game = timedGame({ date: "2026-08-14", startTime: "23:30" });
    const span = gameSpan(game, { periods: 2, periodMinutes: 45 });
    assert.equal(span.end.getTime() - span.start.getTime(), 105 * MINUTE_MS);
    const feed = buildIcal({
      name: "Test",
      domain: "example.test",
      now: new Date("2026-08-01T00:00:00Z"),
      items: [{ uid: "game-1", title: "Night game", location: null, ...span }],
    });
    // Riga is UTC+3 in August: 23:30 → 20:30Z, plus 105 minutes → 22:15Z.
    assert.match(feed, /DTSTART:20260814T203000Z\r\nDTEND:20260814T221500Z/);
  });

  test("a game past midnight occupies its venue into the next morning", () => {
    const night = gameBooking({ id: 1, venueId: 7, status: "normal", ...timedGame({ date: "2026-08-14", startTime: "23:30" }) }, null);
    assert.ok(night);
    const morning = eventBooking({ id: 2, venueId: 7, date: "2026-08-15", startTime: "00:30", endDate: null, endTime: "02:00" });
    const elsewhere = eventBooking({ id: 3, venueId: 8, date: "2026-08-15", startTime: "00:30", endDate: null, endTime: "02:00" });
    assert.deepEqual(venueClashes([night, morning, elsewhere]), [{ first: night, second: morning }]);
  });
});

describe("shown and played games", () => {
  test("only a cancelled game is not shown; a postponed one is shown but not scheduled", () => {
    assert.equal(isGameScheduled({ status: "postponed" }), false);
    assert.equal(isGameScheduled({ status: "technical" }), true);
    assert.equal(isGameShown({ status: "normal" }), true);
    assert.equal(isGameShown({ status: "technical" }), true);
    assert.equal(isGameShown({ status: "cancelled" }), false);
    assert.equal(isGameShown({ status: "postponed" }), true);
  });

  test("a started cancelled or postponed game is not played", () => {
    const now = new Date("2026-06-01T00:00:00Z");
    assert.equal(isGamePlayed({ date: "2026-05-10", startTime: "18:00", status: "cancelled" }, now), false);
    assert.equal(isGamePlayed({ date: "2026-05-10", startTime: "18:00", status: "postponed" }, now), false);
    assert.equal(isGamePlayed({ date: "2026-05-10", startTime: "18:00", status: "technical" }, now), true);
  });

  test("a malformed date or time never counts as started", () => {
    assert.equal(hasGameStarted({ date: "10.05.2026", startTime: "18:00" }, Date.now()), false);
    assert.equal(hasGameStarted({ date: "2026-05-10", startTime: "" }, Date.now()), false);
  });
});

// Правка 11: time by Riga under any system time zone.
const ZONES = ["UTC", "Europe/Riga", "America/Los_Angeles", "Pacific/Kiritimati", "Asia/Tokyo"];
const originalTz = process.env.TZ;

/** Runs the check with the process in each zone, first proving that the zone really changed. */
function inEveryZone(check: (zone: string) => void) {
  const offsets = new Set<number>();
  for (const zone of ZONES) {
    process.env.TZ = zone;
    offsets.add(new Date(2026, 0, 1).getTimezoneOffset());
    check(zone);
  }
  // UTC 0, Riga -120, Los Angeles 480, Kiritimati -840, Tokyo -540 in January: five different offsets.
  assert.equal(offsets.size, ZONES.length, "the time zone of the process did not change");
}

describe("time by Riga (fix 11)", () => {
  afterEach(() => {
    if (originalTz === undefined) delete process.env.TZ;
    else process.env.TZ = originalTz;
  });

  test("a game turns into a result exactly once, at its start, whatever the system zone", () => {
    // 2026-10-25 is the day Riga goes back from UTC+3 to UTC+2 (at 04:00 → 03:00), so the offset changes that day.
    for (const game of [
      { date: "2026-05-10", startTime: "18:00", status: "normal" as const, startUtc: Date.UTC(2026, 4, 10, 15, 0) },
      { date: "2026-10-25", startTime: "11:00", status: "normal" as const, startUtc: Date.UTC(2026, 9, 25, 9, 0) },
      { date: "2026-01-03", startTime: "00:15", status: "normal" as const, startUtc: Date.UTC(2026, 0, 2, 22, 15) },
    ]) {
      inEveryZone((zone) => {
        const states: boolean[] = [];
        for (let offset = -3; offset <= 3; offset++) states.push(isGamePlayed(game, game.startUtc + offset * MINUTE_MS));
        assert.deepEqual(states, [false, false, false, true, true, true, true], `${game.date} ${game.startTime} in ${zone}`);
        assert.equal(isGamePlayed(game, game.startUtc - MINUTE_MS), false, `one minute before, ${zone}`);
        assert.equal(isGamePlayed(game, game.startUtc), true, `at the start, ${zone}`);
      });
    }
  });

  test("the instant of a Riga wall-clock time does not depend on the system zone", () => {
    inEveryZone(() => {
      assert.equal(rigaInstant("2026-03-29", "12:00"), Date.UTC(2026, 2, 29, 9, 0));
      assert.equal(rigaInstant("2026-03-28", "12:00"), Date.UTC(2026, 2, 28, 10, 0));
    });
  });

  test("an event becomes past at its end, not on the morning of its day", () => {
    const event = { date: "2026-06-12", endDate: null, endTime: "20:00" };
    const end = Date.UTC(2026, 5, 12, 17, 0);
    inEveryZone(() => {
      assert.equal(hasEventEnded(event, Date.UTC(2026, 5, 12, 6, 0)), false, "morning of its day");
      assert.equal(hasEventEnded(event, end - MINUTE_MS), false);
      assert.equal(hasEventEnded(event, end), true);
    });
  });

  test("a multi-day event is past only at the end of its last day", () => {
    const event = { date: "2026-06-12", endDate: "2026-06-14", endTime: "16:00" };
    inEveryZone(() => {
      assert.equal(hasEventEnded(event, Date.UTC(2026, 5, 13, 21, 0)), false);
      assert.equal(hasEventEnded(event, Date.UTC(2026, 5, 14, 12, 59)), false);
      assert.equal(hasEventEnded(event, Date.UTC(2026, 5, 14, 13, 0)), true);
    });
  });

  test("a game without a score is listed in the warnings only once it has started", () => {
    const later = { id: 1, date: "2026-05-10", startTime: "18:00", status: "normal" as const, homeScore: null };
    const earlier = { id: 2, date: "2026-05-10", startTime: "10:00", status: "normal" as const, homeScore: null };
    const scored = { id: 3, date: "2026-05-09", startTime: "10:00", status: "normal" as const, homeScore: 1 };
    const cancelled = { id: 4, date: "2026-05-09", startTime: "12:00", status: "cancelled" as const, homeScore: null };
    const start = Date.UTC(2026, 4, 10, 15, 0);
    inEveryZone(() => {
      assert.deepEqual(gamesWithoutScore([later, earlier, scored, cancelled], start - MINUTE_MS).map((game) => game.id), [2]);
      assert.deepEqual(gamesWithoutScore([later, earlier, scored, cancelled], start).map((game) => game.id), [1, 2]);
    });
  });
});
