import assert from "node:assert/strict";
import { describe, test } from "node:test";

import {
  eventBooking,
  eventPlayersOutsideLineup,
  eventSideMismatches,
  finishedCurrentChampionships,
  gameBooking,
  goalCountMismatches,
  namesakes,
  playersWithoutTeam,
  staffPlayerMismatches,
  teamSportMismatches,
  venueClashes,
} from "@/lib/rules/warnings";

type Kind = Parameters<typeof goalCountMismatches>[1][number]["kind"];
const goal = (gameId: number, kind: Kind, side: "home" | "away") => ({ gameId, kind, side });

describe("goals in the feed against the score", () => {
  const scored = { id: 1, status: "normal" as const, homeScore: 2, awayScore: 1 };

  test("an own goal counts for the side it is recorded on; a missed penalty does not count", () => {
    const events = [goal(1, "goal", "home"), goal(1, "own_goal", "home"), goal(1, "penalty_goal_10m", "away"), goal(1, "missed_penalty", "away")];
    assert.deepEqual(goalCountMismatches([scored], events), []);
  });

  test("a missing goal is reported with both counts", () => {
    assert.deepEqual(goalCountMismatches([scored], [goal(1, "goal", "home"), goal(1, "goal", "away")]), [
      { gameId: 1, feed: { home: 1, away: 1 }, score: { home: 2, away: 1 } },
    ]);
  });

  test("technical games and games without a score are not checked", () => {
    const technical = { id: 2, status: "technical" as const, homeScore: 3, awayScore: 0 };
    const unscored = { id: 3, status: "normal" as const, homeScore: null, awayScore: null };
    assert.deepEqual(goalCountMismatches([technical, unscored], [goal(3, "goal", "home")]), []);
  });
});

describe("events against the game's lineup", () => {
  const lineups = [
    { gameId: 1, playerId: 7, side: "home" as const },
    { gameId: 1, playerId: 8, side: "away" as const },
  ];
  const event = (id: number, fields: Partial<Parameters<typeof eventSideMismatches>[0][number]>) =>
    ({ id, gameId: 1, kind: "goal" as const, side: "home" as const, playerId: null, secondPlayerId: null, ...fields });

  test("a player outside the lineup is reported, the assist too; a game without a lineup is not checked", () => {
    const events = [event(1, { playerId: 9, secondPlayerId: 7 }), event(2, { playerId: 7, secondPlayerId: 10 }), event(3, { gameId: 2, playerId: 9 })];
    assert.deepEqual(eventPlayersOutsideLineup(events, lineups), [
      { eventId: 1, gameId: 1, playerId: 9 },
      { eventId: 2, gameId: 1, playerId: 10 },
    ]);
  });

  test("a side different from the lineup's is reported, except for an own goal", () => {
    const events = [
      event(1, { playerId: 8, side: "home" }),
      event(2, { playerId: 8, side: "home", kind: "own_goal" }),
      event(3, { playerId: 7, side: "home" }),
      event(4, { playerId: 9, side: "away" }),
    ];
    assert.deepEqual(eventSideMismatches(events, lineups), [
      { eventId: 1, gameId: 1, playerId: 8, eventSide: "home", lineupSide: "away" },
    ]);
  });
});

test("a team linked to an entry of another sport's championship", () => {
  const result = teamSportMismatches({
    entryTeams: [{ entryId: 1, teamId: 10 }, { entryId: 1, teamId: 20 }],
    teams: [{ id: 10, sportId: 1 }, { id: 20, sportId: 2 }],
    entries: [{ id: 1, championshipId: 5 }],
    championships: [{ id: 5, seasonId: 50 }],
    seasons: [{ id: 50, sportId: 1 }],
  });
  assert.deepEqual(result, [{ entryId: 1, teamId: 20 }]);
});

describe("venue clashes", () => {
  const game = (id: number, venueId: number, startTime: string, status: "normal" | "cancelled" | "postponed" = "normal") =>
    gameBooking({ id, venueId, status, date: "2026-05-10", startTime, endTime: null, periods: null, periodMinutes: null }, { periods: 2, periodMinutes: 30 });

  test("by venue record: the same venue clashes, another venue does not", () => {
    const first = game(1, 3, "10:00");
    const second = game(2, 3, "11:00");
    const elsewhere = game(3, 4, "10:00");
    assert.ok(first && second && elsewhere);
    assert.deepEqual(venueClashes([second, elsewhere, first]), [{ first, second }]);
  });

  test("an event too close after a game clashes; two events do not", () => {
    // Game 10:00–11:15 (2 × 30 + 15); the event at 11:30 is within the buffer.
    const first = game(1, 3, "10:00");
    const close = eventBooking({ id: 5, venueId: 3, date: "2026-05-10", startTime: "11:30", endDate: null, endTime: "13:00" });
    const other = eventBooking({ id: 6, venueId: 3, date: "2026-05-10", startTime: "12:00", endDate: null, endTime: "14:00" });
    assert.ok(first);
    assert.deepEqual(venueClashes([first, close, other]), [{ first, second: close }]);
  });

  test("cancelled and postponed games take no venue time", () => {
    assert.equal(game(1, 3, "10:00", "cancelled"), null);
    assert.equal(game(1, 3, "10:00", "postponed"), null);
  });
});

describe("hints", () => {
  describe("players without a team", () => {
    const CURRENT = 10;
    const OLD = 9;
    const players = [
      { id: 1, status: "active" as const }, // in a team of the current season
      { id: 2, status: "active" as const }, // no roster row at all
      { id: 3, status: "active" as const }, // only in an old season
      { id: 4, status: "active" as const }, // row marked aizgājis
      { id: 5, status: "former" as const }, // a former player has no team on purpose
      { id: 6, status: "external" as const },
      { id: 7, status: "active" as const }, // in a team of another sport's current season
    ];
    const OTHER_SPORT_CURRENT = 20;
    const rosters = [
      { playerId: 1, seasonId: CURRENT, hasLeft: false },
      { playerId: 3, seasonId: OLD, hasLeft: false },
      { playerId: 4, seasonId: CURRENT, hasLeft: true },
      { playerId: 7, seasonId: OTHER_SPORT_CURRENT, hasLeft: false },
    ];
    const ids = (current: number[]) => playersWithoutTeam(players, rosters, new Set(current)).map((player) => player.id);

    test("an active player in no team of a current season, whatever the sport; aizgājis is not a team", () => {
      assert.deepEqual(ids([CURRENT, OTHER_SPORT_CURRENT]), [2, 3, 4]);
    });

    test("former and external players are never listed", () => {
      assert.ok(!ids([CURRENT]).includes(5) && !ids([CURRENT]).includes(6));
    });

    test("without any current season every season counts", () => {
      assert.deepEqual(ids([]), [2, 4]);
    });
  });

  test("namesakes regardless of word order, case, Latvian letters and birthdate", () => {
    const players = [
      { id: 1, name: "Jānis Kociņš" },
      { id: 2, name: "kocins janis" },
      { id: 3, name: "Pēteris Kociņš" },
    ];
    assert.deepEqual(namesakes(players).map((group) => group.map((player) => player.id)), [[1, 2]]);
  });

  test("'also a player' with another name or birthdate; an empty staff birthdate is no difference", () => {
    const players = [{ id: 1, name: "Anna Ozoliņa", birthdate: "2000-01-02" }];
    const same = { playerId: 1, name: "Ozoliņa Anna", birthdate: null };
    const otherDate = { playerId: 1, name: "Anna Ozoliņa", birthdate: "2000-02-01" };
    const otherName = { playerId: 1, name: "Anna Bērziņa", birthdate: "2000-01-02" };
    assert.deepEqual(staffPlayerMismatches([same, otherDate, otherName], players), [
      { staff: otherDate, nameDiffers: false, birthdateDiffers: true },
      { staff: otherName, nameDiffers: true, birthdateDiffers: false },
    ]);
  });

  test("a current championship whose games are all over; postponed or coming games keep it", () => {
    const now = Date.UTC(2026, 5, 1);
    const championships = [1, 2, 3, 4].map((id) => ({ id, isCurrent: true }));
    const entries = [1, 2, 3, 4].map((id) => ({ id: id * 10, championshipId: id }));
    const played = { date: "2026-05-01", startTime: "10:00", status: "normal" as const };
    const games = [
      { ...played, homeEntryId: 10, awayEntryId: null },
      { ...played, homeEntryId: null, awayEntryId: 20 },
      { ...played, homeEntryId: 20, awayEntryId: null, date: "2026-07-01" },
      { ...played, homeEntryId: 30, awayEntryId: null, status: "postponed" as const },
      { ...played, homeEntryId: 40, awayEntryId: null, status: "cancelled" as const },
    ];
    assert.deepEqual(finishedCurrentChampionships({ championships, entries, games, now }).map((item) => item.id), [1]);
    assert.deepEqual(finishedCurrentChampionships({ championships: [{ id: 1, isCurrent: false }], entries, games, now }), []);
  });
});
