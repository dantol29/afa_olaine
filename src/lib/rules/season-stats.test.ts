import assert from "node:assert/strict";
import { test } from "node:test";

import { dataCoverage, officialFigures, playerGames, seasonLeaders, sortCoverage, sumFigures, seasonStats, sortPlayerGames, sortSeasonPlayers, type SeasonEvent, type SeasonGame, type SeasonLineup, seasonTotalRows } from "./season-stats";

const game = (id: number, homeScore: number | null, awayScore: number | null, changes: Partial<SeasonGame> = {}): SeasonGame =>
  ({ id, status: "normal", homeScore, awayScore, extraTime: false, side: "home", playedUnscored: false, regulation: { periods: 2, periodMinutes: 45 }, ...changes });
const line = (gameId: number, playerId: number, isStarter: boolean | null, side: "home" | "away" = "home"): SeasonLineup =>
  ({ gameId, side, playerId, isStarter });
const event = (gameId: number, kind: SeasonEvent["kind"], playerId: number | null, minute: number, secondPlayerId: number | null = null, side: "home" | "away" = "home"): SeasonEvent =>
  ({ gameId, side, kind, playerId, secondPlayerId, minute, sequence: null });

test("results are counted from our side; games to come, cancelled and postponed ones are left out", () => {
  const { totals, coverage } = seasonStats([
    game(1, 3, 1), game(2, 2, 0, { side: "away" }), game(3, 1, 1), game(4, null, null),
    game(5, 5, 0, { status: "cancelled" }), game(6, null, null, { status: "postponed" }),
  ], [], []);
  assert.deepEqual(totals, { games: 3, wins: 1, draws: 1, losses: 1, scored: 4, conceded: 4 });
  assert.equal(coverage.games, 3);
});

test("starts, appearances from the bench, minutes, goals and cards of a player", () => {
  const stats = seasonStats([game(1, 1, 0)], [line(1, 10, true), line(1, 11, false), line(1, 12, false), line(1, 99, true, "away")], [
    event(1, "substitution", 11, 60, 10), event(1, "goal", 11, 70), event(1, "yellow", 10, 20), event(1, "own_goal", 11, 80),
    event(1, "goal", 99, 5, null, "away"),
  ]);
  const by = new Map(stats.players.map((row) => [row.playerId, row]));
  assert.deepEqual([by.get(10)?.games, by.get(10)?.starts, by.get(10)?.minutes, by.get(10)?.yellow], [1, 1, 60, 1]);
  assert.deepEqual([by.get(11)?.games, by.get(11)?.fromBench, by.get(11)?.minutes, by.get(11)?.goals], [1, 1, 30, 1]);
  assert.equal(by.has(12), false);
  assert.equal(by.has(99), false);
});

test("nothing is guessed: without substitutions no minutes, without a split neither starts nor minutes", () => {
  const stats = seasonStats([game(1, 1, 0), game(2, 0, 0)], [line(1, 10, true), line(2, 20, null)], [event(2, "goal", 20, 3)]);
  const by = new Map(stats.players.map((row) => [row.playerId, row]));
  assert.deepEqual([by.get(10)?.games, by.get(10)?.starts, by.get(10)?.minutes], [1, 1, null]);
  assert.deepEqual([by.get(20)?.games, by.get(20)?.starts, by.get(20)?.fromBench, by.get(20)?.minutes, by.get(20)?.goals], [1, null, null, null, 1]);
  assert.deepEqual(stats.coverage, { games: 2, withLineup: 2, withSubstitutions: 0 });
});

test("the table sorts by any column, unknown figures last and equal ones by name", () => {
  const rows = seasonStats([game(1, 1, 0)], [line(1, 1, true), line(1, 2, null), line(1, 3, true)], [event(1, "substitution", 9, 60, 3)])
    .players.filter((row) => row.playerId !== 9).map((row) => ({ ...row, name: ["", "Zane", "Anna", "Bruno"][row.playerId] }));
  assert.deepEqual(sortSeasonPlayers(rows, "minutes").map((row) => row.name), ["Zane", "Bruno", "Anna"]);
  assert.deepEqual(sortSeasonPlayers(rows, "name").map((row) => row.name), ["Anna", "Bruno", "Zane"]);
  assert.deepEqual(sortSeasonPlayers(rows, "games").map((row) => row.name), ["Anna", "Bruno", "Zane"]);
});

test("partial data gives no false whole: an unnamed player going off, a game without a score, an unlisted scorer", () => {
  const stats = seasonStats(
    [game(1, 1, 0), game(2, null, null)],
    [line(1, 10, true), line(1, 7, false), line(2, 10, true)],
    [event(1, "substitution", 7, 60), event(1, "goal", 30, 10)],
  );
  const by = new Map(stats.players.map((row) => [row.playerId, row]));
  assert.deepEqual([by.get(10)?.games, by.get(10)?.splitGames, by.get(10)?.minutes, by.get(7)?.minutes], [1, 1, null, null]);
  assert.deepEqual([by.get(30)?.games, by.get(30)?.goals], [1, 1]);
  assert.deepEqual(stats.coverage, { games: 1, withLineup: 1, withSubstitutions: 0 });
});

test("a championship that keeps no score counts its played games for the players, not for results", () => {
  const stats = seasonStats(
    [game(1, null, null, { playedUnscored: true }), game(2, null, null, { playedUnscored: true }), game(3, null, null)],
    [line(1, 10, null), line(3, 10, null)],
    [event(1, "goal", 10, 5)],
  );
  assert.deepEqual([stats.players[0].games, stats.players[0].goals, stats.coverage.games], [1, 1, 1]);
  assert.equal(stats.totals.games, 0);
});

test("a player's games: the part in each, agreeing with the season table", () => {
  const all = [game(1, 1, 0), game(2, 0, 2), game(3, 1, 1)];
  const lineups = [line(1, 10, true), line(2, 10, false), line(3, 10, false), line(1, 11, false), line(2, 11, true)];
  const events = [
    event(1, "substitution", 11, 75, 10), event(1, "goal", 10, 5), event(2, "substitution", 10, 60, 11),
    event(3, "substitution", 11, 80, 12), event(3, "yellow", 10, 90),
  ];
  const rows = playerGames(10, all, lineups, events);
  assert.deepEqual(rows.map((row) => [row.role, row.onMinute, row.offMinute, row.minutes, row.goals, row.yellow]), [
    ["starter", null, 75, 75, 1, 0], ["substitute", 60, null, 30, 0, 0], ["bench", null, null, 0, 0, 1],
  ]);
  const total = seasonStats(all, lineups, events).players.find((row) => row.playerId === 10);
  assert.deepEqual([total?.games, total?.minutes], [2, 105]);
});

test("a player's games: sent off is not substituted, an unclear bench is not called one, a bench-only player is kept", () => {
  const all = [game(1, 1, 0), game(2, 0, 0)];
  const lineups = [line(1, 10, true), line(1, 11, false), line(2, 11, false)];
  const events = [event(1, "red", 10, 60), event(2, "substitution", 12, 70, 13)];
  assert.deepEqual(playerGames(10, all, lineups, events).map((row) => [row.offMinute, row.sentOff]), [[60, true]]);
  assert.deepEqual(playerGames(11, all, lineups, events).map((row) => row.role), ["reserve", "bench"]);
  const kept = seasonStats(all, lineups, events, 11).players.find((row) => row.playerId === 11);
  assert.deepEqual([kept?.games, kept?.starts, kept?.fromBench], [0, 0, 0]);
});

test("a player's games sort by any column, unknown last, otherwise newest first", () => {
  const row = (gameId: number, score: string | null, minutes: number | null, atHome = true) =>
    ({ gameId, role: "starter" as const, sentOff: false, onMinute: null, offMinute: null, goals: 0, yellow: 0, red: 0, minutes, score, atHome });
  const rows = [row(3, "1:0", null), row(2, "0:5", 90, false), row(1, "2:2", 30)];
  assert.deepEqual(sortPlayerGames(rows, "date").map((item) => item.gameId), [3, 2, 1]);
  assert.deepEqual(sortPlayerGames(rows, "minutes").map((item) => item.gameId), [2, 1, 3]);
  assert.deepEqual(sortPlayerGames(rows, "result").map((item) => item.gameId), [2, 3, 1]);
  assert.deepEqual(sortPlayerGames(rows, "goals").map((item) => item.gameId), [3, 2, 1]);
});

test("turned round, both tables keep unknown figures last", () => {
  const person = (name: string, minutes: number | null) =>
    ({ name, minutes, playerId: 1, games: 1, splitGames: 0, starts: null, fromBench: null, minuteGames: 0, goals: 0, yellow: 0, red: 0 });
  const people = [person("Anna", 30), person("Bruno", null), person("Zane", 90)];
  assert.deepEqual(sortSeasonPlayers(people, "minutes", true).map((row) => row.name), ["Anna", "Zane", "Bruno"]);
  assert.deepEqual(sortSeasonPlayers(people, "name", true).map((row) => row.name), ["Zane", "Bruno", "Anna"]);
  const row = (gameId: number, minutes: number | null) =>
    ({ gameId, role: "starter" as const, sentOff: false, onMinute: null, offMinute: null, goals: 0, yellow: 0, red: 0, minutes, score: null, atHome: true });
  const games = [row(3, null), row(2, 90), row(1, 30)];
  assert.deepEqual(sortPlayerGames(games, "minutes", true).map((item) => item.gameId), [1, 2, 3]);
  assert.deepEqual(sortPlayerGames(games, "date", true).map((item) => item.gameId), [1, 2, 3]);
});

test("data coverage counts every played game, also one with nothing written down", () => {
  const all = [
    { ...game(1, 1, 0), over: true }, { ...game(2, null, null), over: true }, { ...game(3, null, null), over: false },
    { ...game(4, 0, 0, { status: "cancelled" }), over: true }, { ...game(5, 3, 0, { status: "technical" }), over: true },
  ];
  const counts = dataCoverage(all, [line(1, 10, true), line(1, 11, false)], [
    event(1, "substitution", 11, 60, 10), event(1, "goal", 10, 5, 11),
  ]);
  assert.deepEqual(counts, { games: 2, lineup: 1, starters: 1, substitutions: 1, assists: 1, scoringGames: 1, missing: { lineup: [2], starters: [2], substitutions: [2], assists: [] } });
  const rows = [counts, { ...counts, lineup: 2 }];
  assert.deepEqual(sortCoverage(rows, "lineup").map((row) => row.lineup), [2, 1]);
  assert.deepEqual(sortCoverage(rows, "season", true).map((row) => row.lineup), [2, 1]);
});

test("leaders: three places with ties at the third, no zeros, no empty boards", () => {
  const player = (playerId: number, name: string, goals: number) => ({
    playerId, name, games: 1, splitGames: 0, starts: null, fromBench: null, minutes: null, minuteGames: 0, goals, yellow: 0, red: 0,
  });
  const boards = seasonLeaders([player(1, "Zane", 1), player(2, "Anna", 1), player(3, "Ilze", 5), player(4, "Kate", 2), player(5, "Līga", 0)]);
  assert.deepEqual(boards.map((board) => board.figure), ["games", "goals"]);
  assert.deepEqual(boards[1].rows.map((row) => row.player.name), ["Ilze", "Kate", "Anna", "Zane"]);
});

test("entries add up; what nobody knows stays unknown", () => {
  const known = { games: 2, splitGames: 2, starts: 1, fromBench: 1, minutes: 100, minuteGames: 2, goals: 1, yellow: 0, red: 0 };
  const unknown = { games: 3, splitGames: 0, starts: null, fromBench: null, minutes: null, minuteGames: 0, goals: 2, yellow: 1, red: 0 };
  assert.deepEqual(sumFigures([unknown, known]), { ...known, games: 5, goals: 3, yellow: 1 });
  assert.equal(sumFigures([unknown]).minutes, null);
});

test("a game spent on the bench does not count among those that say who started", () => {
  const stats = seasonStats([game(1, 1, 0)], [line(1, 10, true), line(1, 11, false)], [event(1, "substitution", 12, 60, 10)], 11);
  const bench = stats.players.find((row) => row.playerId === 11);
  assert.deepEqual([bench?.games, bench?.splitGames, bench?.starts], [0, 0, 0]);
});

test("officials: games listed and the cards their name carries without a player", () => {
  const game = { id: 1, side: "home" as const, date: "2026-05-01", homeScore: 1, awayScore: 0, status: "normal" as const, playedUnscored: false, regulation: null };
  const card = (kind: "yellow" | "red", playerName: string) => ({ gameId: 1, side: "home" as const, kind, playerId: null, playerName });
  const rows = officialFigures(
    [game] as never, [], [card("yellow", "Treneris Ivars"), card("red", "Cits Cilvēks")] as never,
    [{ gameId: 1, side: "home", staffId: 7, roleText: "Galvenais treneris" }, { gameId: 1, side: "away", staffId: 8, roleText: null }],
    new Map([[7, new Set(["ivars treneris"])]]),
  );
  assert.deepEqual(rows, [{ staffId: 7, role: "Galvenais treneris", games: 1, yellow: 1, red: 0, cards: [{ gameId: 1, date: game.date, kind: "yellow", minute: null }] }]);
});

test("a season's table sums a player's championships, lists a friendly one without counting it", () => {
  const row = (playerId: number, games: number, goals: number) => ({
    playerId, name: `Paraugs ${playerId}`, birthYear: "2008", games, splitGames: games, starts: games, fromBench: 0,
    minutes: games * 90, minuteGames: games, goals, yellow: 0, red: 0,
  });
  const rows = seasonTotalRows([
    { entryId: 1, label: "Līga", isFriendly: false, players: [row(1, 3, 2)] },
    { entryId: 2, label: "Kauss", isFriendly: false, players: [row(1, 2, 1)] },
    { entryId: 3, label: "Pārbaudes", isFriendly: true, players: [row(1, 4, 5), row(2, 1, 0)] },
  ]);
  assert.deepEqual(rows.map((player) => [player.playerId, player.games, player.goals, player.minutes]), [[1, 5, 3, 450]]);
  assert.deepEqual(rows[0].parts.map((part) => part.label), ["Līga", "Kauss", "Pārbaudes"]);
});
