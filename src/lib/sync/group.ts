// Observations of all connections of one run → games. Runs after every connection was read, so the order in which the
// connections were read cannot change the result. Sides are compared without regard to home and away: an observation
// that lists a stored game's sides the other way round is turned to the stored orientation (score, shootout, protocol
// sides swapped); one whose sides fit neither way is a question.
//   1. With a known number: the key is (source type, number). A known link of any connection of that type with that
//      number is that game; Black and Orange seeing one number make one group.
//   2. Exactly the same game of this connection: the same date and sides and the same time, linked by this connection
//      without a number (the number is now filled in) or with a number the row no longer shows (kept); without a number
//      at all, linked by this source type at the same time (10:00 and 16:00 are two games).
//   3. The rest: a game this connection links on that date with those sides, not taken by step 2, is that game when
//      its time was set by the admin and the numbers do not contradict; otherwise a question "is it this game?" — the
//      run never creates a second copy of one real game by itself. A game of that date and sides without a link of
//      this type (a manual one, or another source type's) is the same question, whatever its time. Otherwise a new game.
//   Two rows of one read with the same date, time and sides (and no number) are one question "same time": they are set
//   aside before steps 1–3, so none of them takes the stored game and leaves the others to be created anew. Rows the
//   same in every value may be answered "it is one game": from then on such rows of that connection with that date, time
//   and sides are one observation, while they stay the same as each other.
// Before step 1, a row whose (source type, number) the admin deleted (sync_ignored_games) is dropped, unless a game
// links that number again (the admin linked it by hand): it creates no game, asks nothing, links to nothing. A row
// without a number cannot be remembered and is never dropped. Its number stays in the run's raw list (`rawNumbers`),
// which is harmless: that list is only compared with the numbers of links, and a dropped number has none.
// Pure.
import { canonicalJson, ignoredNumberKey, newGameKey, sideKeyPart, sidesKeyPart } from "@/lib/sync/keys";
import { matchSide, sideContext } from "@/lib/sync/match/sides";
import type {
  Connection, ConnectionRead, GameGroup, KnownGame, Observation, ObservedGame, RunContext, SideMatch, SideRef, SourceType,
  SyncSnapshot, StoredProposal,
} from "@/lib/sync/types";

const isRef = (side: SideMatch): side is SideRef => side.kind === "entry" || side.kind === "opponent";

export function sideRefsOf(row: KnownGame["row"]): [SideRef, SideRef] {
  const ref = (entryId: number | null, opponentId: number | null): SideRef =>
    (entryId !== null ? { kind: "entry", entryId } : { kind: "opponent", opponentId: opponentId! });
  return [ref(row.homeEntryId, row.homeOpponentId), ref(row.awayEntryId, row.awayOpponentId)];
}

/** A fixed order of observations, so the input order never matters (the protocol is compared last, as a tie-break). */
export function compareObservations(a: ObservedGame, b: ObservedGame): number {
  const head = (game: ObservedGame) => canonicalJson({ ...game, protocol: null });
  return a.sourceId - b.sourceId || head(a).localeCompare(head(b)) || canonicalJson(a.protocol).localeCompare(canonicalJson(b.protocol));
}

const isOwnEntry = (side: SideRef, entryId: number) => side.kind === "entry" && side.entryId === entryId;

/**
 * The observations of one read: only rows where one side is this connection's own entry, with sides matched. A side
 * whose number or name says it is ours but the other sign disagrees ("conflict") keeps the row: it is asked about,
 * and the game it may be is not taken for missing.
 */
export function observationsOf(read: Extract<ConnectionRead, { state: "read" }>, conn: Connection, snapshot: SyncSnapshot): Observation[] {
  const ctx = sideContext(conn, snapshot);
  return [...read.games].sort(compareObservations).flatMap((game) => {
    const sides: [SideMatch, SideMatch] = [matchSide(game.home, ctx), matchSide(game.away, ctx)];
    const ours = sides.some((side) => (side.kind === "conflict"
      ? isOwnEntry(side.byNumber, conn.entryId) || isOwnEntry(side.byName, conn.entryId)
      : isRef(side) && isOwnEntry(side, conn.entryId)));
    return ours ? [{ game, sides }] : [];
  });
}

/** "<connection>|<subject key>" of every connection whose identical rows the admin called one game. */
function answeredOneGame(proposals: readonly StoredProposal[]): Set<string> {
  return new Set(proposals.filter((proposal) => proposal.kind === "same_time" && proposal.status === "applied").flatMap((proposal) => {
    const sourceIds = (proposal.after as { observations: { sourceId: number }[] }).observations.map((observation) => observation.sourceId);
    // Only a connection that itself gave the row more than once was asked about.
    return sourceIds.filter((sourceId, index) => sourceIds.indexOf(sourceId) !== index).map((sourceId) => `${sourceId}|${proposal.subjectKey}`);
  }));
}

type Draft = Omit<GameGroup, "connections" | "context">;

const swapScore = (score: { home: number; away: number } | null) => (score === null ? null : { home: score.away, away: score.home });
const otherSide = <S extends "home" | "away" | null>(side: S): S => (side === "home" ? "away" : side === "away" ? "home" : side) as S;

/** The observation with home and away swapped: the sides, the score, the shootout and every side in the protocol. */
export function flipObservation(observation: Observation): Observation {
  const { game } = observation;
  const protocol = game.protocol.kind !== "read" ? game.protocol : {
    kind: "read" as const,
    protocol: {
      ...game.protocol.protocol,
      events: game.protocol.protocol.events?.map((event) => ({ ...event, side: otherSide(event.side) })) ?? null,
      lineups: game.protocol.protocol.lineups?.map((row) => ({ ...row, side: otherSide(row.side) })) ?? null,
      coaches: game.protocol.protocol.coaches.map((coach) => ({ ...coach, side: otherSide(coach.side) })),
    },
  };
  return {
    game: { ...game, home: game.away, away: game.home, score: swapScore(game.score), shootout: swapScore(game.shootout), protocol },
    sides: [observation.sides[1], observation.sides[0]],
    ...(observation.flipped ? {} : { flipped: true as const }),
  };
}

type Orientation = "same" | "reversed" | null;

const sameRef = (a: SideMatch, b: SideRef) => canonicalJson(a) === canonicalJson(b);

/** Both sides known: equal as stored or the other way round. */
function strictOrientation(sides: readonly SideMatch[], stored: [SideRef, SideRef]): Orientation {
  if (sameRef(sides[0], stored[0]) && sameRef(sides[1], stored[1])) return "same";
  if (sameRef(sides[0], stored[1]) && sameRef(sides[1], stored[0])) return "reversed";
  return null;
}

/**
 * For a game found by its number: our own entry decides the orientation; the other side may be a name the matcher
 * does not know (an opponent renamed), but a known side that is not the stored one makes it a question.
 */
function numberOrientation(sides: readonly SideMatch[], stored: [SideRef, SideRef], entryId: number): Orientation {
  const strict = strictOrientation(sides, stored);
  if (strict !== null) return strict;
  const own = (side: SideMatch) => (side.kind === "conflict" ? isOwnEntry(side.byNumber, entryId) || isOwnEntry(side.byName, entryId) : isRef(side) && isOwnEntry(side, entryId));
  const observedAt = sides.findIndex(own);
  const storedAt = stored.findIndex((side) => isOwnEntry(side, entryId));
  if (observedAt < 0 || storedAt < 0) return null;
  const other = sides[1 - observedAt];
  if (other.kind === "conflict" || (isRef(other) && !sameRef(other, stored[1 - storedAt]))) return null;
  return observedAt === storedAt ? "same" : "reversed";
}

/** Whether rows of one list say the same in every value (the protocol aside: one failed read must not tell them apart). */
export function identicalRows(games: readonly ObservedGame[]): boolean {
  return new Set(games.map((game) => canonicalJson({ ...game, protocol: null }))).size === 1;
}

export function groupObservations(reads: readonly ConnectionRead[], snapshot: SyncSnapshot, context: RunContext): GameGroup[] {
  const connections = new Map(snapshot.connections.map((conn) => [conn.sourceId, conn]));
  const typeOf = (sourceId: number): SourceType | null => connections.get(sourceId)?.type ?? null;
  const games = [...snapshot.games].sort((a, b) => a.id - b.id);
  const gameById = new Map(games.map((game) => [game.id, game]));
  const byNumber = new Map<string, number>();
  for (const game of games) {
    for (const link of game.links) {
      const type = typeOf(link.sourceId);
      if (type !== null && link.externalId !== null && !byNumber.has(`${type}|${link.externalId}`)) byNumber.set(`${type}|${link.externalId}`, game.id);
    }
  }
  const hasLinkOfType = (game: KnownGame, type: SourceType) => game.links.some((link) => typeOf(link.sourceId) === type);
  /** Games of that date with those sides, either way round. */
  const sameDaySides = (date: string, sides: readonly SideMatch[]) => games.flatMap((game) => {
    if (game.row.date !== date) return [];
    const orientation = strictOrientation(sides, sideRefsOf(game.row));
    return orientation === null ? [] : [{ game, orientation }];
  });

  const drafts = new Map<string, Draft>();
  const add = (key: string, base: Omit<Draft, "key" | "observations">, observation: Observation) => {
    const draft = drafts.get(key) ?? { key, observations: [], ...base };
    draft.observations.push(observation);
    drafts.set(key, draft);
  };
  // Numbers this run gave to a known game (a link without a number filled in): another connection's row with that
  // number is the same game, not a new one.
  const runNumbers = new Map<string, number>();
  const attach = (game: KnownGame, orientation: "same" | "reversed", observation: Observation) => {
    if (observation.game.externalId !== null) {
      const key = `${observation.game.sourceType}|${observation.game.externalId}`;
      if (!byNumber.has(key) && !runNumbers.has(key)) runNumbers.set(key, game.id);
    }
    add(`game:${game.id}`, { gameId: game.id, sides: sideRefsOf(game.row) }, orientation === "reversed" ? flipObservation(observation) : observation);
  };
  const ask = (key: string, candidates: { game: KnownGame; orientation: Orientation }[], observation: Observation) => {
    const draft = drafts.get(key);
    const ids = [...new Set([...(draft?.candidateGameIds ?? []), ...candidates.map((candidate) => candidate.game.id)])].sort((a, b) => a - b);
    const reversed = [...new Set([...(draft?.reversedCandidateIds ?? []), ...candidates.filter((candidate) => candidate.orientation === "reversed").map((candidate) => candidate.game.id)])].sort((a, b) => a - b);
    add(key, { gameId: null, sides: observation.sides, question: "sameGame", candidateGameIds: ids, reversedCandidateIds: reversed }, observation);
  };

  type Pending = { conn: Connection; observation: Observation };
  const all: Pending[] = [];
  for (const read of [...reads].sort((a, b) => a.sourceId - b.sourceId)) {
    if (read.state !== "read") continue;
    const conn = connections.get(read.sourceId);
    if (!conn) continue;
    for (const observation of observationsOf(read, conn, snapshot)) {
      const { externalId } = observation.game;
      const key = externalId === null ? null : ignoredNumberKey(conn.type, externalId);
      if (key !== null && snapshot.ignoredNumbers.has(key) && !byNumber.has(key)) continue;
      all.push({ conn, observation });
    }
  }
  // A game taken by one connection's row is not offered to another row of the same connection.
  const claimed = new Set<string>();
  const claim = (sourceId: number, gameId: number) => claimed.add(`${sourceId}|${gameId}`);
  const isClaimed = (sourceId: number, gameId: number) => claimed.has(`${sourceId}|${gameId}`);
  const linkOf = (game: KnownGame, sourceId: number) => game.links.find((link) => link.sourceId === sourceId);

  // Numberless rows one list gives twice with other values (same date, time, sides either way round): which is which cannot be told.
  const twinKey = ({ conn, observation: { game, sides } }: Pending) =>
    canonicalJson([conn.sourceId, game.date, game.time, [sideKeyPart(sides[0], game.home.name), sideKeyPart(sides[1], game.away.name)].sort()]);
  const numberlessRows = new Map<string, Pending[]>();
  for (const pending of all) {
    if (pending.observation.game.externalId !== null) continue;
    // Appended in place: copying the list for every row is quadratic on a source that repeats one row thousands of times.
    const key = twinKey(pending);
    const rows = numberlessRows.get(key);
    if (rows) rows.push(pending);
    else numberlessRows.set(key, [pending]);
  }
  // «It is one game», answered before (the applied "same time" proposal is its memory): the repeats are dropped.
  const oneGame = answeredOneGame(snapshot.proposals);
  const repeats = new Set<Pending>();
  for (const rows of numberlessRows.values()) {
    const { conn, observation: { game, sides } } = rows[0];
    const key = newGameKey(game, sidesKeyPart(sides, [game.home.name, game.away.name]));
    if (rows.length > 1 && oneGame.has(`${conn.sourceId}|${key}`) && identicalRows(rows.map((row) => row.observation.game))) {
      for (const repeat of rows.splice(1)) repeats.add(repeat);
    }
  }
  const kept = all.filter((pending) => !repeats.has(pending));
  const isTwin = (pending: Pending) => pending.observation.game.externalId === null && numberlessRows.get(twinKey(pending))!.length > 1;
  for (const { observation } of kept.filter(isTwin)) {
    const { game, sides } = observation;
    // The stored games they may be are not "gone" for this connection (maybeSeenBy below).
    add(`new:${observation.game.sourceType}|${game.date}|${game.time ?? ""}|${sidesKeyPart(sides, [game.home.name, game.away.name])}`, {
      gameId: null, sides, question: "sameTime",
      candidateGameIds: sameDaySides(game.date, sides).map((candidate) => candidate.game.id),
    }, observation);
  }

  // Step 1: known numbers.
  const rest: Pending[] = [];
  for (const pending of kept.filter((candidate) => !isTwin(candidate))) {
    const { conn, observation } = pending;
    const known = observation.game.externalId === null ? undefined : byNumber.get(`${conn.type}|${observation.game.externalId}`);
    if (known === undefined) {
      rest.push(pending);
      continue;
    }
    const game = gameById.get(known)!;
    const orientation = numberOrientation(observation.sides, sideRefsOf(game.row), conn.entryId);
    claim(conn.sourceId, game.id);
    if (orientation === null) ask(`same:${conn.type}|${observation.game.externalId}`, [{ game, orientation: null }], observation);
    else attach(game, orientation, observation);
  }

  // Step 2: exactly the same game of this connection (same date, sides and time).
  const fuzzy: Pending[] = [];
  for (const pending of rest) {
    const { conn, observation } = pending;
    const { game } = observation;
    const exact = sameDaySides(game.date, observation.sides).filter(({ game: candidate }) => {
      if (candidate.row.startTime !== game.time || isClaimed(conn.sourceId, candidate.id)) return false;
      const own = linkOf(candidate, conn.sourceId);
      if (own) return own.externalId === null || game.externalId === null;
      // Without a number, a link of this source type without a number (Black's link, seen now by Orange).
      return game.externalId === null && candidate.links.some((link) => typeOf(link.sourceId) === conn.type && link.externalId === null);
    });
    if (exact.length === 1) {
      claim(conn.sourceId, exact[0].game.id);
      attach(exact[0].game, exact[0].orientation as "same" | "reversed", observation);
    } else fuzzy.push(pending);
  }

  // Step 3: the rest.
  for (const { conn, observation } of fuzzy) {
    const { game } = observation;
    const sidesText = sidesKeyPart(observation.sides, [game.home.name, game.away.name]);
    const questionKey = game.externalId !== null ? `same:${conn.type}|${game.externalId}` : `same:${conn.type}|${game.date}|${game.time ?? ""}|${sidesText}`;
    const numbered = game.externalId === null ? undefined : runNumbers.get(`${conn.type}|${game.externalId}`);
    if (numbered !== undefined) {
      const target = gameById.get(numbered)!;
      const orientation = numberOrientation(observation.sides, sideRefsOf(target.row), conn.entryId);
      claim(conn.sourceId, target.id);
      if (orientation === null) ask(questionKey, [{ game: target, orientation: null }], observation);
      else attach(target, orientation, observation);
      continue;
    }
    const sameDay = sameDaySides(game.date, observation.sides);
    // A game whose number this connection still lists is alive on its own: another game, not this one.
    const listed = (candidate: KnownGame) => {
      const number = linkOf(candidate, conn.sourceId)?.externalId ?? null;
      return number !== null && context.rawNumbers.get(conn.sourceId)?.has(number) === true;
    };
    const own = sameDay.filter(({ game: candidate }) => linkOf(candidate, conn.sourceId) !== undefined && !isClaimed(conn.sourceId, candidate.id) && !listed(candidate));
    if (own.length > 0) {
      const compatible = own.filter(({ game: candidate }) => {
        const number = linkOf(candidate, conn.sourceId)!.externalId;
        return number === null || game.externalId === null || number === game.externalId;
      });
      // The admin moved the game's time by hand: the source's other time is that game (the field rules then propose).
      const byManualTime = compatible.filter(({ game: candidate }) => candidate.manualFields.includes("startTime"));
      if (own.length === 1 && byManualTime.length === 1) {
        claim(conn.sourceId, byManualTime[0].game.id);
        attach(byManualTime[0].game, byManualTime[0].orientation as "same" | "reversed", observation);
      } else ask(questionKey, own, observation);
      continue;
    }
    const manual = sameDay.filter(({ game: candidate }) => !hasLinkOfType(candidate, conn.type));
    if (manual.length > 0) ask(questionKey, manual, observation);
    else if (game.externalId !== null) add(`new:${conn.type}|${game.externalId}`, { gameId: null, sides: observation.sides }, observation);
    else add(`new:${conn.type}|${game.date}|${game.time ?? ""}|${sidesText}`, { gameId: null, sides: observation.sides }, observation);
  }

  // Who may have seen a game without it being matched: its number in their raw list, or it is a candidate of their question.
  const maybeSeen = new Map<number, Set<number>>();
  const markSeen = (gameId: number, sourceId: number) => maybeSeen.set(gameId, (maybeSeen.get(gameId) ?? new Set()).add(sourceId));
  for (const game of games) {
    for (const link of game.links) {
      if (link.externalId !== null && context.rawNumbers.get(link.sourceId)?.has(link.externalId)) markSeen(game.id, link.sourceId);
    }
  }
  for (const draft of drafts.values()) {
    for (const gameId of draft.candidateGameIds ?? []) for (const observation of draft.observations) markSeen(gameId, observation.game.sourceId);
  }

  // Known games a fully read connection links to but did not see: a group without observations ("missing").
  for (const game of games) {
    if (drafts.has(`game:${game.id}`)) continue;
    const watched = game.links.some((link) => {
      const state = context.states.get(link.sourceId);
      return state?.state === "read" && state.list === "full" && connections.get(link.sourceId)?.enabled === true;
    });
    if (watched) drafts.set(`game:${game.id}`, { key: `game:${game.id}`, gameId: game.id, observations: [], sides: sideRefsOf(game.row) });
  }

  return [...drafts.values()]
    .map((draft): GameGroup => {
      const known = draft.gameId === null ? null : gameById.get(draft.gameId)!;
      const linkedEnabled = (known?.links ?? []).map((link) => link.sourceId).filter((sourceId) => connections.get(sourceId)?.enabled === true);
      const observers = draft.observations.map((observation) => observation.game.sourceId);
      const observations = [...draft.observations].sort((a, b) => compareObservations(a.game, b.game));
      const seenBy = draft.gameId === null ? [] : [...(maybeSeen.get(draft.gameId) ?? [])].sort((a, b) => a - b);
      return {
        ...draft, observations, connections: [...new Set([...linkedEnabled, ...observers])].sort((a, b) => a - b), context,
        ...(seenBy.length > 0 ? { maybeSeenBy: seenBy } : {}),
      };
    })
    .sort((a, b) => a.key.localeCompare(b.key));
}
