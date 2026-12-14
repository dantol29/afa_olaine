import assert from "node:assert/strict";
import { describe, test } from "node:test";

import {
  eventBooking,
  eventPlayersOutsideLineup,
  eventSideMismatches,
  finishedCurrentChampionships,
  gameBooking,
  goalCountMismatches,
  minBirthYear,
  namesakes,
  opponentsWithoutLogo,
  playersTooOld,
  staleConnections,
  standingsAlarm,
  teamGameClashes,
  playersWithoutTeam,
  staffPlayerMismatches,
  venueClashes, seasonYears, seasonYearWarning,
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

test("games of one championship need no break between them; they still may not overlap", () => {
  const regulation = { id: 2, periods: 2, periodMinutes: 20 };
  const at = (id: number, startTime: string, championshipId = regulation.id) => gameBooking(
    { id, venueId: 1, status: "normal", date: "2026-05-10", startTime, endTime: null, periods: null, periodMinutes: null },
    { ...regulation, id: championshipId },
  )!;
  assert.deepEqual(venueClashes([at(1, "13:00"), at(2, "14:00")]), []);
  assert.equal(venueClashes([at(1, "13:00"), at(2, "13:30")]).length, 1);
  assert.equal(venueClashes([at(1, "13:00"), at(2, "14:00", 3)]).length, 1);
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

describe("one team in two games at once", () => {
  // Entries 1 and 2: two squads of one league, both made of team 100. Entry 3: team 100's entry in the cup.
  const entries = [{ id: 1, championshipId: 10 }, { id: 2, championshipId: 10 }, { id: 3, championshipId: 20 }, { id: 4, championshipId: 20 }];
  const links = [{ entryId: 1, teamId: 100 }, { entryId: 2, teamId: 100 }, { entryId: 3, teamId: 100 }, { entryId: 4, teamId: 200 }];
  const regulations = [{ id: 10, periods: 2, periodMinutes: 30 }, { id: 20, periods: null, periodMinutes: null }];
  let venueId = 0;
  const game = (id: number, homeEntryId: number | null, awayEntryId: number | null, startTime: string, values: Partial<Parameters<typeof teamGameClashes>[0][number]> = {}) => ({
    id, homeEntryId, awayEntryId, venueId: ++venueId, status: "normal" as const, date: "2026-05-02", startTime, endTime: null, periods: null, periodMinutes: null, ...values,
  });
  const pairs = (games: Parameters<typeof teamGameClashes>[0]) =>
    teamGameClashes(games, entries, links, regulations).map((clash) => [clash.first.id, clash.second.id, clash.entryId, clash.teamIds]);

  test("one entry with two games that overlap", () => {
    assert.deepEqual(pairs([game(2, 1, null, "10:30"), game(1, null, 1, "10:00")]), [[1, 2, 1, [100]]]);
  });

  test("a league and a cup entry of one team", () => {
    assert.deepEqual(pairs([game(1, 1, null, "10:00"), game(2, 3, null, "10:30")]), [[1, 2, null, [100]]]);
  });

  test("two squads of one championship play at once: nothing to say, and their meeting is one game", () => {
    assert.deepEqual(pairs([game(1, 1, null, "10:00"), game(2, 2, null, "10:00")]), []);
    assert.deepEqual(pairs([game(1, 1, 2, "10:00")]), []);
  });

  test("entries of different championships without a common team do not clash", () => {
    assert.deepEqual(pairs([game(1, 1, null, "10:00"), game(2, 4, null, "10:00")]), []);
  });

  test("a cancelled or postponed game takes no time", () => {
    assert.deepEqual(pairs([game(1, 1, null, "10:00"), game(2, 1, null, "10:00", { status: "cancelled" })]), []);
    assert.deepEqual(pairs([game(1, 1, null, "10:00"), game(2, 1, null, "10:00", { status: "postponed" })]), []);
  });

  test("the end is the one rule of a game's end: the championship's regulation, or the known end", () => {
    // 2 × 30 min and a 15 min break end at 11:15; touching is not overlapping.
    assert.deepEqual(pairs([game(1, 1, null, "10:00"), game(2, 1, null, "11:15")]), []);
    assert.equal(pairs([game(1, 1, null, "10:00"), game(2, 1, null, "11:14")]).length, 1);
    assert.deepEqual(pairs([game(1, 1, null, "10:00", { endTime: "10:20" }), game(2, 1, null, "10:30")]), []);
  });

  test("a pair at one venue is left to the venue clash", () => {
    assert.deepEqual(pairs([game(1, 1, null, "10:00", { venueId: 900 }), game(2, 1, null, "10:00", { venueId: 900 })]), []);
  });
});

describe("a connection without a successful load", () => {
  const HOUR = 60 * 60 * 1000;
  const now = Date.UTC(2026, 5, 10);
  const connection = (id: number, values: { isEnabled?: boolean; isScheduled?: boolean; createdAt?: number } = {}) =>
    ({ id, isEnabled: true, isScheduled: true, createdAt: now - 1000 * HOUR, ...values });
  const run = (sourceId: number, status: "success" | "partial" | "error", hoursAgo: number) => ({ sourceId, status, startedAt: now - hoursAgo * HOUR });
  const stale = (connections: ReturnType<typeof connection>[], runs: ReturnType<typeof run>[]) =>
    staleConnections(connections, runs, now).map((row) => [row.connection.id, row.lastSuccessAt]);

  test("a success within 48 hours is fine; an older one is not, whatever partial runs came after", () => {
    assert.deepEqual(stale([connection(1)], [run(1, "success", 47)]), []);
    assert.deepEqual(stale([connection(1)], [run(1, "success", 49), run(1, "partial", 1), run(1, "error", 2)]), [[1, now - 49 * HOUR]]);
  });

  test("never a success: an old connection is listed, a new one not yet", () => {
    assert.deepEqual(stale([connection(1), connection(2, { createdAt: now - 47 * HOUR })], [run(1, "error", 1)]), [[1, null]]);
  });

  test("a switched-off or by-hand connection never alarms", () => {
    assert.deepEqual(stale([connection(1, { isEnabled: false }), connection(2, { isScheduled: false })], []), []);
  });
});

test("the homepage table alarm: only a table that has a link and cannot be shown", () => {
  assert.equal(standingsAlarm(null), null, "no link");
  assert.equal(standingsAlarm({ status: "ok" }), null);
  assert.equal(standingsAlarm({ status: "noOurRow" }), "tabulā nav atrasta mūsu komanda");
  assert.equal(standingsAlarm({ status: "readFailed", error: "HTTP 404" }), "LFF lapu neizdevās nolasīt: HTTP 404");
});

describe("players older than the team's age", () => {
  test("the age at the start of the name, the year of the season", () => {
    for (const [name, age] of [["U12", 12], ["WU12", 12], ["U15 A", 15], ["U8 meitenes", 8], ["u10", 10]] as const) {
      assert.equal(minBirthYear(name, "Futbols 2026", 2030), 2026 - age, name);
    }
    assert.equal(minBirthYear("2. līga", "2026", 2026), null);
    assert.equal(minBirthYear("Veterāni", "2026", 2026), null);
    assert.equal(minBirthYear("U12", "Futzāls 2026/27", 2027), 2014, "a winter season keeps its limit after New Year");
    assert.equal(minBirthYear("U12", "Pavasaris", 2027), 2015, "a season without a year: the current one");
  });

  test("only current rows of working teams, only the older ones", () => {
    const players = [{ id: 1, birthdate: "2013-12-31" }, { id: 2, birthdate: "2014-01-01" }, { id: 3, birthdate: "2017-05-05" }];
    const row = (playerId: number, teamId: number, values: { seasonId?: number; hasLeft?: boolean } = {}) => ({ playerId, teamId, seasonId: 5, hasLeft: false, ...values });
    const found = playersTooOld({
      teams: [{ id: 1, name: "U12", sportId: 1, isActive: true }, { id: 2, name: "U12 B", sportId: 1, isActive: false }],
      sports: [{ id: 1, currentSeasonId: 5 }],
      seasons: [{ id: 4, name: "2025" }, { id: 5, name: "2026" }],
      rosters: [row(1, 1), row(2, 1), row(3, 1), row(1, 2), row(1, 1, { seasonId: 4 }), row(1, 1, { hasLeft: true })],
      players,
      today: "2026-05-01",
    });
    assert.deepEqual(found.map(({ player, team, minYear }) => [player.id, team.id, minYear]), [[1, 1, 2014]]);
    assert.equal(minBirthYear("U15", "2027", 2027), 2012, "the club's rule: born 2012 may play U15 in 2027");
    assert.equal(minBirthYear("U17", "2027", 2027), 2009, "U17 takes one year more");
    assert.equal(minBirthYear("U16", "2027", 2027), 2011, "no other age does");
  });
});

test("opponents without a logo: each once, with its first game of the coming 30 days", () => {
  const game = (id: number, date: string, awayOpponentId: number | null, status: "normal" | "cancelled" = "normal") =>
    ({ id, date, startTime: "10:00", status, homeOpponentId: null, awayOpponentId });
  const opponents = [1, 2, 3, 4, 5].map((id) => ({ id, logoPhotoId: id === 2 ? 7 : null }));
  const found = opponentsWithoutLogo([
    game(1, "2026-05-20", 1), game(2, "2026-05-10", 1), game(3, "2026-05-10", 2), game(4, "2026-05-31", 3), game(5, "2026-06-01", 4),
    game(6, "2026-05-02", 5, "cancelled"), game(7, "2026-04-30", 5),
    // Our two entries against each other: no opponent at all.
    game(8, "2026-05-03", null),
  ], opponents, "2026-05-01");
  assert.deepEqual(found.map(({ opponent, game: first }) => [opponent.id, first.id]), [[1, 2], [3, 4]]);
});

describe("a loaded game of another year than the season's name", () => {
  test("the years a season name allows: one, or both of a winter season; none without a year", () => {
    assert.deepEqual(seasonYears("2027"), [2027]);
    assert.deepEqual(seasonYears("2026/27"), [2026, 2027]);
    assert.deepEqual(seasonYears("Ziema 2026/2027"), [2026, 2027]);
    assert.deepEqual(seasonYears("2026-27"), [2026, 2027]);
    assert.deepEqual(seasonYears("Jaunā sezona"), []);
  });

  test("a 2026 game in «2027» warns with the count and the dates", () => {
    assert.equal(seasonYearWarning(["2027-04-01", "2026-05-31"], "2027"), "Brīdinājums: gads neatbilst sezonai „2027”, spēles: 1 (31.05.2026.)");
    assert.equal(
      seasonYearWarning(["2026-05-04", "2026-05-03", "2026-05-02", "2026-05-01", "2026-05-01"], "2027"),
      "Brīdinājums: gads neatbilst sezonai „2027”, spēles: 5 (01.05.2026., 01.05.2026., 02.05.2026. …)",
    );
  });

  test("January 2027 in «2026/27», a season without a year and an empty list say nothing", () => {
    assert.equal(seasonYearWarning(["2027-01-10", "2026-09-01"], "2026/27"), null);
    assert.equal(seasonYearWarning(["2026-05-31"], "Jaunā"), null);
    assert.equal(seasonYearWarning([], "2027"), null);
  });
});
