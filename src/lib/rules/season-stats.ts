// A season's figures of one of our entries: the team's results and each player's part, from the games' protocols.
//
// Nothing is guessed. A player's starts and substitute appearances are unknown where the source did not split the
// line-up; their minutes are counted only for games where that split is known AND our substitutions were written
// down — a protocol without a single substitution would otherwise give every starter the whole game.
import type { gameEvents, gameLineups, games } from "@/db/schema";

import { nameKey } from "@/lib/player-import";
import { playerParticipation } from "@/lib/rules/participation";
import { countsForStatistics, PLAYER_GOAL_KINDS } from "@/lib/rules/player-stats";
import type { Regulation } from "@/lib/rules/time";

type Game = typeof games.$inferSelect;
type Event = typeof gameEvents.$inferSelect;
type Lineup = typeof gameLineups.$inferSelect;

export type SeasonGame = Pick<Game, "id" | "status" | "homeScore" | "awayScore" | "extraTime"> & {
  /** The side our entry plays on. */
  side: "home" | "away";
  /** The championship keeps no score and the game is over: it counts for the players, not for results. */
  playedUnscored: boolean;
  regulation: Regulation | null;
};
export type SeasonLineup = Pick<Lineup, "gameId" | "side" | "playerId" | "isStarter">;
export type SeasonEvent = Pick<Event, "gameId" | "side" | "kind" | "playerId" | "secondPlayerId" | "minute" | "sequence">;

export type SeasonPlayer = {
  playerId: number;
  games: number;
  /** Games whose line-up says who started; `starts` and `fromBench` are sums over these. */
  splitGames: number;
  /** Null: no game of the player's says who started. */
  starts: number | null;
  fromBench: number | null;
  /** The sum over `minuteGames`; null when no game gives the player's minutes. */
  minutes: number | null;
  minuteGames: number;
  goals: number;
  yellow: number;
  red: number;
};

export type SeasonStats = {
  totals: { games: number; wins: number; draws: number; losses: number; scored: number; conceded: number };
  coverage: { games: number; withLineup: number; withSubstitutions: number };
  players: SeasonPlayer[];
};

/** The games that count, each with our side's line-up and events. Both the season table and a player's list of games
 *  go through here, so their figures cannot differ. */
function countedGames<Game extends SeasonGame, Event extends SeasonEvent>(allGames: readonly Game[], lineups: readonly SeasonLineup[], events: readonly Event[]) {
  return allGames.flatMap((game) => {
    // The page is one championship's own, so a friendly one is counted on it too.
    if (!countsForStatistics({ ...game, isFriendly: false })) return [];
    const lineup = lineups.filter((row) => row.gameId === game.id && row.side === game.side);
    const ours = events.filter((event) => event.gameId === game.id && event.side === game.side);
    // Without a score the game is not played yet, or not fully known: it is left out of every figure. A championship
    // that keeps no score is the exception, and there a record of who played or what happened is what shows the game.
    const hasScore = game.homeScore !== null && game.awayScore !== null;
    if (!hasScore && !(game.playedUnscored && (lineup.length > 0 || ours.length > 0))) return [];
    // Minutes need every substitution of ours to name both players: with the one going off unknown, somebody would
    // be given the whole game.
    const substitutions = ours.filter((event) => event.kind === "substitution");
    const fullSubstitutions = substitutions.length > 0
      && substitutions.every((event) => event.playerId !== null && event.secondPlayerId !== null);
    return [{ game, lineup, ours, fullSubstitutions }];
  });
}

/** A game's official of one side, as the protocol lists them. */
export type SeasonOfficial = { gameId: number; side: "home" | "away"; staffId: number; roleText: string | null };

/** A card an official got, with the game it was in (a second yellow counts as red). */
export type OfficialCard = { gameId: number; date: string; kind: "yellow" | "red"; minute: number | null };
export type OfficialFigures = { staffId: number; role: string | null; games: number; yellow: number; red: number; cards: OfficialCard[] };

/**
 * Our officials over the games that count, with the cards their name carries without a player: a card of an official
 * who did not take the field (sync/solve/protocol.ts). `names` — each official's spellings as name keys.
 */
export function officialFigures(
  allGames: readonly (SeasonGame & { date: string })[], lineups: readonly SeasonLineup[],
  events: readonly (SeasonEvent & { playerName: string | null })[],
  officials: readonly SeasonOfficial[], names: ReadonlyMap<number, ReadonlySet<string>>,
): OfficialFigures[] {
  const figures = new Map<number, OfficialFigures>();
  const counted = countedGames([...allGames].sort((a, b) => a.date.localeCompare(b.date)), lineups, events);
  for (const { game, ours } of counted) {
    const listed = officials.filter((row) => row.gameId === game.id && row.side === game.side);
    for (const staffId of new Set(listed.map((row) => row.staffId))) {
      const row = figures.get(staffId) ?? { staffId, role: null, games: 0, yellow: 0, red: 0, cards: [] };
      figures.set(staffId, row);
      row.games += 1;
      // The latest game's role.
      row.role = listed.find((official) => official.staffId === staffId)!.roleText ?? row.role;
      const cards = ours.filter((event) => event.playerId === null && event.playerName !== null && names.get(staffId)?.has(nameKey(event.playerName)));
      row.yellow += cards.filter((event) => event.kind === "yellow").length;
      row.red += cards.filter((event) => event.kind === "red" || event.kind === "second_yellow").length;
      for (const event of cards) {
        if (event.kind === "yellow") row.cards.push({ gameId: game.id, date: game.date, kind: "yellow", minute: event.minute ?? null });
        else if (event.kind === "red" || event.kind === "second_yellow") row.cards.push({ gameId: game.id, date: game.date, kind: "red", minute: event.minute ?? null });
      }
    }
  }
  return [...figures.values()].sort((a, b) => b.games - a.games || a.staffId - b.staffId);
}

export type PlayerGame = {
  gameId: number;
  /** "bench": stayed there, known because the substitutions are complete; "reserve": started there, what followed is
   *  not known. "listed": the source does not say who started. "unlisted": a goal or card without a line-up row. */
  role: "starter" | "substitute" | "bench" | "reserve" | "listed" | "unlisted";
  sentOff: boolean;
  onMinute: number | null;
  offMinute: number | null;
  /** Null: not known. */
  minutes: number | null;
  goals: number;
  yellow: number;
  red: number;
};

/** One player's part in each counted game that names them, in the order of `allGames`. */
export function playerGames(
  playerId: number, allGames: readonly SeasonGame[], lineups: readonly SeasonLineup[], events: readonly SeasonEvent[],
): PlayerGame[] {
  return countedGames(allGames, lineups, events).flatMap(({ game, lineup, ours, fullSubstitutions }) => {
    const row = lineup.find((line) => line.playerId === playerId);
    const own = ours.filter((event) => event.playerId === playerId);
    const count = (...kinds: Event["kind"][]) => own.filter((event) => kinds.includes(event.kind)).length;
    const goals = own.filter((event) => PLAYER_GOAL_KINDS.has(event.kind)).length;
    const yellow = count("yellow");
    const red = count("red", "second_yellow");
    if (!row && goals + yellow + red === 0) return [];
    const part = playerParticipation({
      playerId, lineup, events: ours, extraTime: game.extraTime, regulation: fullSubstitutions ? game.regulation : null,
    });
    const role: PlayerGame["role"] = !row ? "unlisted" : row.isStarter === null ? "listed"
      : row.isStarter ? "starter" : part.tookField ? "substitute" : fullSubstitutions ? "bench" : "reserve";
    const onMinute = role === "substitute"
      ? ours.find((event) => event.kind === "substitution" && event.playerId === playerId)?.minute ?? null : null;
    const off = role === "starter" || role === "substitute"
      ? ours.find((event) => (event.kind === "substitution" && event.secondPlayerId === playerId)
        || (event.playerId === playerId && (event.kind === "red" || event.kind === "second_yellow"))) : undefined;
    const offMinute = off?.minute ?? null;
    const sentOff = off !== undefined && off.kind !== "substitution";
    return [{ gameId: game.id, role, onMinute, offMinute, sentOff, minutes: part.minutes, goals, yellow, red }];
  });
}

export function seasonStats(
  allGames: readonly SeasonGame[], lineups: readonly SeasonLineup[], events: readonly SeasonEvent[],
  /** Keeps this player even with nothing to show: their own page says "0 games", not "unknown". */
  keepPlayerId?: number,
): SeasonStats {
  const totals = { games: 0, wins: 0, draws: 0, losses: 0, scored: 0, conceded: 0 };
  const coverage = { games: 0, withLineup: 0, withSubstitutions: 0 };
  const players = new Map<number, SeasonPlayer>();
  const player = (playerId: number) => {
    const found = players.get(playerId)
      ?? { playerId, games: 0, splitGames: 0, starts: null, fromBench: null, minutes: null, minuteGames: 0, goals: 0, yellow: 0, red: 0 };
    players.set(playerId, found);
    return found;
  };

  for (const { game, lineup, ours, fullSubstitutions } of countedGames(allGames, lineups, events)) {
    coverage.games += 1;
    if (lineup.length > 0) coverage.withLineup += 1;
    // Minutes need every substitution of ours to name both players: with the one going off unknown, somebody would
    // be given the whole game.
    if (fullSubstitutions) coverage.withSubstitutions += 1;
    if (game.homeScore !== null && game.awayScore !== null) {
      const [own, their] = game.side === "home" ? [game.homeScore, game.awayScore] : [game.awayScore, game.homeScore];
      totals.games += 1;
      totals.scored += own;
      totals.conceded += their;
      if (own > their) totals.wins += 1;
      else if (own < their) totals.losses += 1;
      else totals.draws += 1;
    }

    for (const row of lineup) {
      const figures = player(row.playerId);
      const part = playerParticipation({
        playerId: row.playerId, lineup, events: ours, extraTime: game.extraTime,
        regulation: fullSubstitutions ? game.regulation : null,
      });
      // Where the source does not say who took the field, being in the protocol is what counts.
      if (part.tookField !== false) figures.games += 1;
      if (row.isStarter !== null) {
        // Only games counted in `games`, or a game on the bench would cover for one whose starters are unknown.
        if (part.tookField !== false) figures.splitGames += 1;
        figures.starts = (figures.starts ?? 0) + (row.isStarter ? 1 : 0);
        figures.fromBench = (figures.fromBench ?? 0) + (!row.isStarter && part.tookField ? 1 : 0);
      }
      if (part.minutes !== null && part.tookField) {
        figures.minutes = (figures.minutes ?? 0) + part.minutes;
        figures.minuteGames += 1;
      }
    }

    // A scorer missing from the line-up still played that game.
    const listed = new Set(lineup.map((row) => row.playerId));
    const unlistedScorers = new Set(ours.flatMap((event) =>
      event.playerId !== null && PLAYER_GOAL_KINDS.has(event.kind) && !listed.has(event.playerId) ? [event.playerId] : []));
    for (const playerId of unlistedScorers) player(playerId).games += 1;

    for (const event of ours) {
      if (event.playerId === null) continue;
      if (PLAYER_GOAL_KINDS.has(event.kind)) player(event.playerId).goals += 1;
      else if (event.kind === "yellow") player(event.playerId).yellow += 1;
      else if (event.kind === "red" || event.kind === "second_yellow") player(event.playerId).red += 1;
    }
  }
  // A substitute who stayed on the bench all season has nothing to show.
  return { totals, coverage, players: [...players.values()].filter((row) => row.playerId === keepPlayerId || row.games + row.goals + row.yellow + row.red > 0) };
}

export const SEASON_SORTS = ["minutes", "name", "games", "starts", "fromBench", "goals", "yellow", "red"] as const;
export type SeasonSort = (typeof SEASON_SORTS)[number];
export const isSeasonSort = (value: unknown): value is SeasonSort => SEASON_SORTS.includes(value as SeasonSort);

/** Orders two figures, largest first; an unknown one comes last whichever way the table is turned. */
function compareFigures(a: number | null, b: number | null, reversed: boolean) {
  if (a === b) return 0;
  if (a === null) return 1;
  if (b === null) return -1;
  return reversed ? a - b : b - a;
}

/** Largest first, names by the alphabet; `reversed` turns that round. Names also settle equal figures. */
export function sortSeasonPlayers<Row extends SeasonPlayer & { name: string }>(
  rows: readonly Row[], sort: SeasonSort, reversed = false,
): Row[] {
  const byName = (a: Row, b: Row) => a.name.localeCompare(b.name, "lv");
  return [...rows].sort((a, b) => (sort === "name"
    ? byName(a, b) * (reversed ? -1 : 1)
    : compareFigures(a[sort], b[sort], reversed) || byName(a, b)));
}

export const PLAYER_GAME_SORTS = ["date", "result", "part", "minutes", "goals", "cards"] as const;
export type PlayerGameSort = (typeof PLAYER_GAME_SORTS)[number];
export const isPlayerGameSort = (value: unknown): value is PlayerGameSort => PLAYER_GAME_SORTS.includes(value as PlayerGameSort);

/** The order of the parts in the list: the more of the game a part means, the higher. */
const PART_ORDER: Record<PlayerGame["role"], number> = { starter: 5, substitute: 4, bench: 3, reserve: 2, listed: 1, unlisted: 0 };

/** Our side's goals minus theirs; null without a score. */
export function scoreMargin({ score, atHome }: { score: string | null; atHome: boolean }): number | null {
  if (score === null) return null;
  const [home, away] = score.split(":").map(Number);
  return atHome ? home - away : away - home;
}

/** Largest first (for the result, our biggest win), unknown last; `reversed` turns that round. Rows come newest first,
 *  which "date" keeps (or turns round) and every other order falls back to. */
export function sortPlayerGames<Row extends PlayerGame & { atHome: boolean; score: string | null }>(
  rows: readonly Row[], sort: PlayerGameSort, reversed = false,
): Row[] {
  if (sort === "date") return reversed ? [...rows].reverse() : [...rows];
  const value: Record<Exclude<PlayerGameSort, "date">, (row: Row) => number | null> = {
    result: scoreMargin,
    part: (row) => PART_ORDER[row.role],
    minutes: (row) => row.minutes,
    goals: (row) => row.goals,
    // A sending-off weighs more than any number of yellow cards a game can have.
    cards: (row) => row.red * 10 + row.yellow,
  };
  return [...rows].sort((a, b) => compareFigures(value[sort](a), value[sort](b), reversed));
}

/** What a protocol can lack; each is a column of the data completeness table. */
export const COVERAGE_GAPS = ["lineup", "starters", "substitutions", "assists"] as const;
export type CoverageGap = (typeof COVERAGE_GAPS)[number];
export const isCoverageGap = (value: unknown): value is CoverageGap => COVERAGE_GAPS.includes(value as CoverageGap);

export type DataCoverage = {
  games: number; lineup: number; starters: number; substitutions: number; assists: number;
  /** Games where we scored: only there can an assist be written. */
  scoringGames: number;
  /** The games that lack each thing (for assists: of the games where we scored), so the admin can open them. */
  missing: Record<CoverageGap, number[]>;
};

/**
 * In how many of an entry's played games the protocol has each thing the statistics are counted from. Unlike the
 * season table this counts a played game with nothing written down: that is what is missing. A technical result has
 * no protocol to fill in and is left out.
 */
export function dataCoverage(
  allGames: readonly (SeasonGame & { over: boolean })[], lineups: readonly SeasonLineup[], events: readonly SeasonEvent[],
): DataCoverage {
  const counts: DataCoverage = { games: 0, lineup: 0, starters: 0, substitutions: 0, assists: 0, scoringGames: 0, missing: { lineup: [], starters: [], substitutions: [], assists: [] } };
  for (const game of allGames) {
    const hasScore = game.homeScore !== null && game.awayScore !== null;
    if (game.status !== "normal" || (!hasScore && !game.over)) continue;
    const lineup = lineups.filter((row) => row.gameId === game.id && row.side === game.side);
    const ours = events.filter((event) => event.gameId === game.id && event.side === game.side);
    counts.games += 1;
    if (lineup.length > 0) counts.lineup += 1; else counts.missing.lineup.push(game.id);
    if (lineup.length > 0 && lineup.every((row) => row.isStarter !== null)) counts.starters += 1; else counts.missing.starters.push(game.id);
    const substitutions = ours.filter((event) => event.kind === "substitution");
    if (substitutions.length > 0 && substitutions.every((event) => event.playerId !== null && event.secondPlayerId !== null)) {
      counts.substitutions += 1;
    } else counts.missing.substitutions.push(game.id);
    const goals = ours.filter((event) => PLAYER_GOAL_KINDS.has(event.kind));
    if (goals.length > 0) counts.scoringGames += 1;
    if (goals.some((event) => event.secondPlayerId !== null)) counts.assists += 1;
    else if (goals.length > 0) counts.missing.assists.push(game.id);
  }
  return counts;
}

export const COVERAGE_SORTS = ["season", "games", "lineup", "starters", "substitutions", "assists"] as const;
export type CoverageSort = (typeof COVERAGE_SORTS)[number];
export const isCoverageSort = (value: unknown): value is CoverageSort => COVERAGE_SORTS.includes(value as CoverageSort);

/** "season" is the order the rows come in (freshest season first); the figures go largest first. */
export function sortCoverage<Row extends DataCoverage>(rows: readonly Row[], sort: CoverageSort, reversed = false): Row[] {
  if (sort === "season") return reversed ? [...rows].reverse() : [...rows];
  return [...rows].sort((a, b) => compareFigures(a[sort], b[sort], reversed));
}

const LEADER_PLACES = 3;
export const LEADER_FIGURES = ["games", "minutes", "goals", "yellow", "red"] as const;
export type LeaderFigure = (typeof LEADER_FIGURES)[number];

/**
 * The best by each figure: three places, and everybody who shares the third one, so that nobody is left out by the
 * order of names. Nothing is nobody's lead — a figure no player has above zero is not returned at all.
 */
export function seasonLeaders<Row extends SeasonPlayer & { name: string }>(players: readonly Row[]) {
  return LEADER_FIGURES.flatMap((figure) => {
    const ranked = players
      .flatMap((player) => (player[figure] ? [{ player, value: player[figure] }] : []))
      .sort((a, b) => b.value - a.value || a.player.name.localeCompare(b.player.name, "lv"));
    if (ranked.length === 0) return [];
    const last = ranked[Math.min(LEADER_PLACES, ranked.length) - 1].value;
    return [{ figure, rows: ranked.filter((row) => row.value >= last) }];
  });
}

export type PlayerFigures = Omit<SeasonPlayer, "playerId">;

/** The figures of several entries as one. What no entry knows stays unknown; `splitGames` and `minuteGames` still say
 *  how much of `games` the sums cover. */
export function sumFigures(rows: readonly PlayerFigures[]): PlayerFigures {
  const add = (a: number | null, b: number | null) => (a === null ? b : a + (b ?? 0));
  return rows.reduce<PlayerFigures>((sum, row) => ({
    games: sum.games + row.games, splitGames: sum.splitGames + row.splitGames, starts: add(sum.starts, row.starts),
    fromBench: add(sum.fromBench, row.fromBench), minutes: add(sum.minutes, row.minutes), minuteGames: sum.minuteGames + row.minuteGames,
    goals: sum.goals + row.goals, yellow: sum.yellow + row.yellow, red: sum.red + row.red,
  }), { games: 0, splitGames: 0, starts: null, fromBench: null, minutes: null, minuteGames: 0, goals: 0, yellow: 0, red: 0 });
}

/** One entry of a season, as the season table takes it. */
export type SeasonPart = {
  entryId: number; label: string; isFriendly: boolean;
  players: readonly (SeasonPlayer & { name: string; birthYear: string })[];
};

export type SeasonTotalRow = SeasonPlayer & {
  name: string; birthYear: string;
  parts: { entryId: number; label: string; isFriendly: boolean; figures: SeasonPlayer }[];
};

/** Each player's figures over the season's entries. A friendly entry is listed under the player and stays out of the
 *  sum, as on the player's card; a player with friendly games only is not in the table. */
export function seasonTotalRows(parts: readonly SeasonPart[]): SeasonTotalRow[] {
  const ids = new Set(parts.flatMap((part) => (part.isFriendly ? [] : part.players.map((player) => player.playerId))));
  return [...ids].map((playerId) => {
    const own = parts.flatMap(({ entryId, label, isFriendly, players }) => {
      const figures = players.find((player) => player.playerId === playerId);
      return figures ? [{ entryId, label, isFriendly, figures }] : [];
    });
    const counted = own.filter((part) => !part.isFriendly).map((part) => part.figures);
    const { name, birthYear } = counted[0] as SeasonPlayer & { name: string; birthYear: string };
    return { playerId, name, birthYear, ...sumFigures(counted), parts: own };
  });
}
