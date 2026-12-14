import assert from "node:assert/strict";
import { describe, test } from "node:test";

import {
  buildSchedule,
  calendarMonthKey,
  calendarYearRange,
  gamesMonth,
  monthIndex,
  monthsOfTeam,
  yearToLoad,
  filterScheduleByTeam,
  parseScheduleTeamParam,
  pickHomeEntries,
  pickHomeGames,
  scheduleTeamOptions,
  splitSchedule,
  type ScheduleEvent,
  type ScheduleFilterTeam,
  type ScheduleGameFields,
} from "@/lib/schedule";

const MAIN = { id: 1, name: "2. liga", sort: 2 };
const WU8 = { id: 7, name: "WU8", sort: 0 };
const U10 = { id: 9, name: "U10", sort: 1 };

/** An array gives a game of several teams (both of our entries, or an entry linked to several teams); null, a game of
 *  an entry without teams. */
function game(id: number, rawDate: string, time: string, team: typeof MAIN | (typeof MAIN)[] | null, isPast = false): ScheduleGameFields {
  const teams = team === null ? [] : Array.isArray(team) ? team : [team];
  return { id, rawDate, time, teams, isMainTeam: teams.includes(MAIN), isPast, isPostponed: false, isOverdue: false };
}

const postponed = (entry: ScheduleGameFields, isOverdue = false): ScheduleGameFields => ({ ...entry, isPostponed: true, isOverdue });

/** The club's teams as the server gives them: by sport, then in the admin team order. */
const CLUB_TEAMS: ScheduleFilterTeam[] = [
  { ...WU8, sport: "Futbols", isActive: true },
  { ...U10, sport: "Futbols", isActive: true },
  { ...MAIN, sport: "Futbols", isActive: true },
];
const options = (list: readonly ScheduleFilterTeam[]) => list.map((team) => ({ id: team.id, name: team.name }));

/** `null` is an event of no team; an array gives an event of several teams. */
function event(id: number, rawDate: string, startTime: string, team: typeof MAIN | (typeof MAIN)[] | null, isPast = false): ScheduleEvent {
  const teams = team === null ? [] : Array.isArray(team) ? team : [team];
  return {
    id, title: `Pasākums ${id}`, day: "", month: "", year: "", rawDate, rawEndDate: null, startTime, endTime: "18:00",
    location: "Olaine", address: null, teams, href: null, isPast,
  };
}

const keys = (entries: { key: string }[]) => entries.map((entry) => entry.key);
const withTeams = (entries: ReturnType<typeof buildSchedule<ScheduleGameFields>>) => entries.map((entry) => (entry.kind === "game" ? entry.game : entry.event));

describe("buildSchedule", () => {
  test("merges games and events by date and start time", () => {
    const entries = buildSchedule(
      [game(1, "2026-12-05", "14:00", MAIN), game(2, "2026-11-28", "11:00", MAIN)],
      [event(1, "2026-12-05", "11:00", WU8), event(2, "2026-11-29", "10:00", null)],
    );
    assert.deepEqual(keys(entries), ["game-2", "event-2", "event-1", "game-1"]);
  });

  test("puts a game before an event that starts at the same time", () => {
    const entries = buildSchedule([game(3, "2026-12-05", "11:00", U10)], [event(4, "2026-12-05", "11:00", WU8)]);
    assert.deepEqual(keys(entries), ["game-3", "event-4"]);
  });
});

describe("splitSchedule", () => {
  test("upcoming nearest first, past latest first", () => {
    const entries = buildSchedule(
      [game(1, "2026-10-01", "12:00", MAIN, true), game(2, "2026-12-01", "12:00", MAIN)],
      [event(1, "2026-10-10", "12:00", WU8, true), event(2, "2026-11-30", "12:00", WU8)],
    );
    const { upcoming, past } = splitSchedule(entries);
    assert.deepEqual(keys(upcoming), ["event-2", "game-2"]);
    assert.deepEqual(keys(past), ["event-1", "game-1"]);
  });

  test("a postponed game keeps its place while its date is ahead, and goes after the upcoming ones once it has passed", () => {
    const { upcoming, past } = splitSchedule(buildSchedule(
      [postponed(game(1, "2026-10-01", "12:00", MAIN), true), postponed(game(2, "2026-11-01", "12:00", MAIN)), game(3, "2026-12-01", "12:00", MAIN)],
      [],
    ));
    assert.deepEqual(keys(upcoming), ["game-2", "game-3", "game-1"]);
    assert.deepEqual(keys(past), []);
  });
});

describe("filterScheduleByTeam", () => {
  const entries = buildSchedule(
    [game(1, "2026-12-01", "12:00", MAIN), game(2, "2026-12-02", "12:00", U10)],
    [event(1, "2026-12-03", "12:00", WU8), event(2, "2026-12-04", "12:00", null)],
  );

  test("keeps everything without a team", () => {
    assert.equal(filterScheduleByTeam(entries, null).length, 4);
  });

  test("keeps the team's games and events, and the events of no team", () => {
    assert.deepEqual(keys(filterScheduleByTeam(entries, WU8.id)), ["event-1", "event-2"]);
    assert.deepEqual(keys(filterScheduleByTeam(entries, U10.id)), ["game-2", "event-2"]);
  });

  test("shows an event of several teams under each of them", () => {
    const shared = buildSchedule([], [event(3, "2026-12-05", "12:00", [WU8, U10])]);
    assert.deepEqual(keys(filterScheduleByTeam(shared, WU8.id)), ["event-3"]);
    assert.deepEqual(keys(filterScheduleByTeam(shared, U10.id)), ["event-3"]);
    assert.deepEqual(keys(filterScheduleByTeam(shared, MAIN.id)), []);
    assert.deepEqual(options(scheduleTeamOptions(withTeams(shared), CLUB_TEAMS)), [{ id: 7, name: "WU8" }, { id: 9, name: "U10" }]);
  });

  test("shows a game of several teams under each of them, and a game of no team only without a team chosen", () => {
    const games = buildSchedule([game(5, "2026-12-05", "12:00", [U10, MAIN]), game(6, "2026-12-06", "12:00", null)], []);
    assert.deepEqual(keys(filterScheduleByTeam(games, U10.id)), ["game-5"]);
    assert.deepEqual(keys(filterScheduleByTeam(games, MAIN.id)), ["game-5"]);
    assert.deepEqual(keys(filterScheduleByTeam(games, null)), ["game-5", "game-6"]);
  });
});

describe("scheduleTeamOptions", () => {
  test("lists teams of games and events once, in the admin team order, without events of no team", () => {
    const entries = buildSchedule(
      [game(1, "2026-12-01", "12:00", MAIN), game(2, "2026-12-02", "12:00", U10), game(3, "2026-12-09", "12:00", MAIN)],
      [event(1, "2026-12-03", "12:00", WU8), event(2, "2026-12-04", "12:00", null)],
    );
    assert.deepEqual(options(scheduleTeamOptions(withTeams(entries), CLUB_TEAMS)), [{ id: 7, name: "WU8" }, { id: 9, name: "U10" }, { id: 1, name: "2. liga" }]);
  });

  // Plan §6: two U15 of different sports and a game of two of our entries.
  test("tells apart two teams of one name in two sports by id, each with its sport", () => {
    const footballU15 = { id: 20, name: "U15", sort: 1 };
    const futsalU15 = { id: 30, name: "U15", sort: 0 };
    const teams: ScheduleFilterTeam[] = [{ ...footballU15, sport: "Futbols", isActive: true }, { ...futsalU15, sport: "Futzāls", isActive: true }];
    const entries = buildSchedule([game(1, "2026-12-01", "12:00", [footballU15]), game(2, "2026-12-02", "12:00", futsalU15)], []);
    assert.deepEqual(scheduleTeamOptions(withTeams(entries), teams).map((team) => [team.id, team.name, team.sport]), [[20, "U15", "Futbols"], [30, "U15", "Futzāls"]]);
    assert.deepEqual(keys(filterScheduleByTeam(entries, footballU15.id)), ["game-1"]);
    assert.deepEqual(keys(filterScheduleByTeam(entries, futsalU15.id)), ["game-2"]);
  });

  test("does not list an inactive team, but its id in the address is accepted and filters (plan §5.1)", () => {
    const former = { id: 40, name: "U17", sort: 3 };
    const teams: ScheduleFilterTeam[] = [...CLUB_TEAMS, { ...former, sport: "Futbols", isActive: false }];
    const entries = buildSchedule([game(1, "2026-12-01", "12:00", former), game(2, "2026-12-02", "12:00", U10)], []);
    assert.deepEqual(options(scheduleTeamOptions(withTeams(entries), teams)), [{ id: 9, name: "U10" }]);
    assert.equal(parseScheduleTeamParam("40", teams), 40);
    assert.deepEqual(keys(filterScheduleByTeam(entries, parseScheduleTeamParam("40", teams))), ["game-1"]);
    assert.equal(parseScheduleTeamParam("41", teams), null);
    assert.equal(parseScheduleTeamParam("4x", teams), null);
  });
});

describe("pickHomeGames", () => {
  const played = [game(10, "2026-10-01", "12:00", MAIN, true), game(11, "2026-10-08", "12:00", U10, true), game(12, "2026-10-15", "12:00", MAIN, true)];
  const coming = [game(1, "2026-12-01", "12:00", U10), game(2, "2026-12-05", "12:00", WU8), game(3, "2026-12-12", "12:00", MAIN)];
  const shown = (upcoming: number) => keys(pickHomeGames(buildSchedule([...played, ...coming.slice(0, upcoming)], []), 3));

  test("fills the row with the latest results when fewer games are coming than it has room for", () => {
    assert.deepEqual(shown(0), ["game-12", "game-11", "game-10"]);
    assert.deepEqual(shown(1), ["game-1", "game-12", "game-11"]);
    assert.deepEqual(shown(2), ["game-1", "game-2", "game-12"]);
    assert.deepEqual(shown(3), ["game-3", "game-1", "game-2"]);
  });

  test("shows fewer cards, or none, when there are no more games", () => {
    assert.deepEqual(keys(pickHomeGames(buildSchedule([coming[0]], []), 3)), ["game-1"]);
    assert.deepEqual(keys(pickHomeGames(buildSchedule([], []), 3)), []);
  });
});

describe("pickHomeEntries", () => {
  test("puts the main team's next game first, then the nearest others", () => {
    const { upcoming } = splitSchedule(buildSchedule(
      [game(1, "2026-12-12", "14:00", MAIN), game(2, "2026-12-01", "12:00", U10)],
      [event(1, "2026-11-28", "11:00", WU8), event(2, "2026-11-29", "10:00", null), event(3, "2026-11-30", "10:00", WU8)],
    ));
    assert.deepEqual(keys(pickHomeEntries(upcoming, 3)), ["game-1", "event-1", "event-2"]);
  });

  test("a postponed game is not the main team's next one, and one whose date has passed takes no slot", () => {
    const { upcoming } = splitSchedule(buildSchedule(
      [postponed(game(1, "2026-10-01", "12:00", MAIN), true), postponed(game(2, "2026-11-28", "12:00", MAIN)), game(3, "2026-12-12", "14:00", MAIN)],
      [event(1, "2026-11-29", "11:00", WU8), event(2, "2026-11-30", "10:00", null)],
    ));
    assert.deepEqual(keys(pickHomeEntries(upcoming, 3)), ["game-3", "game-2", "event-1"]);
    assert.deepEqual(keys(pickHomeEntries(splitSchedule(buildSchedule([postponed(game(1, "2026-10-01", "12:00", MAIN), true)], [])).upcoming, 3)), []);
  });

  test("takes the nearest entries when the main team has no upcoming game", () => {
    const { upcoming } = splitSchedule(buildSchedule(
      [game(2, "2026-12-01", "12:00", U10)],
      [event(1, "2026-11-28", "11:00", WU8), event(2, "2026-11-29", "10:00", null)],
    ));
    assert.deepEqual(keys(pickHomeEntries(upcoming, 3)), ["event-1", "event-2", "game-2"]);
  });

  test("shows the main team's game even when it is the only entry", () => {
    const { upcoming } = splitSchedule(buildSchedule([game(1, "2026-12-12", "14:00", MAIN)], []));
    assert.deepEqual(keys(pickHomeEntries(upcoming, 3)), ["game-1"]);
  });
});

describe("months with something in them", () => {
  const index = monthIndex([
    { date: "2026-03-01", teams: [U10, MAIN] },
    { date: "2025-12-30", endDate: "2026-01-02", teams: [U10] },
    { date: "2026-09-01", teams: [] },
    { date: "2026-03-09", teams: [MAIN] },
  ]);

  test("lists each month once in order, every month of a several-day item, and only a team's own with a team chosen", () => {
    assert.deepEqual(monthsOfTeam(index, null), ["2025-12", "2026-01", "2026-03", "2026-09"]);
    assert.deepEqual(monthsOfTeam(index, MAIN.id), ["2026-03"]);
    assert.deepEqual(monthsOfTeam(index, WU8.id), []);
  });

  test("shows the asked month, else the upcoming games, else the latest month", () => {
    assert.equal(gamesMonth("2024-05", true, ["2026-09"]), "2024-05");
    for (const value of [null, "2024-13", "x", ""]) assert.equal(gamesMonth(value, true, ["2026-09"]), null, String(value));
    assert.equal(gamesMonth(null, false, ["2026-03", "2026-09"]), "2026-09");
    assert.equal(gamesMonth(null, false, []), null);
  });

  test("asks the server only for a past year the page does not hold", () => {
    assert.equal(yearToLoad("2024-06", null, "2026-12-11"), 2024);
    assert.equal(yearToLoad("2026-12", null, "2026-12-11"), 2026, "this month has played games");
    assert.equal(yearToLoad("2026-04", 2026, "2026-12-11"), null);
    assert.equal(yearToLoad("2027-01", null, "2026-12-11"), null, "a later month is all upcoming");
    assert.equal(yearToLoad(null, null, "2026-12-11"), null);
  });
});

describe("the month of the calendar", () => {
  test("is the chosen day's, else the asked one, else today's", () => {
    assert.equal(calendarMonthKey("2025-03-04", "2024-01", "2026-12-11"), "2025-03");
    assert.equal(calendarMonthKey(null, "2024-01", "2026-12-11"), "2024-01");
    for (const month of [null, "2024-13", "2024", "x"]) assert.equal(calendarMonthKey("nonsense", month, "2026-12-11"), "2026-12", String(month));
  });

  test("loads its year with the neighbouring days the January and December grids show", () => {
    assert.deepEqual(calendarYearRange(2026), { from: "2025-12-25", to: "2027-01-07" });
  });
});

test("monthIndex goes no further than a year after an item's start, whatever end is stored", () => {
  const index = monthIndex([{ date: "2026-05-10", endDate: "9999-12-31", teams: [{ id: 1 }] }]);
  assert.equal(index.length, 13);
  assert.equal(index.at(-1)?.month, "2027-05");
});

test("monthIndex marks every month of the longest event that can be saved", () => {
  const index = monthIndex([{ date: "2027-03-01", endDate: "2028-03-01", teams: [] }]);
  assert.equal(index.at(-1)?.month, "2028-03");
});
