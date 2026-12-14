// The whole decision step of a sync run: what every connection read + the database snapshot → what to write and what
// to ask. Pure and deterministic.
//
// Order independence: the result depends on the set of reads, never on the order in which they come or in which their
// rows are listed. Reads are taken by source id, observations and roster rows in a fixed order of their own content
// (group.ts), roster rows of every connection are matched before any protocol person (a namesake read by one
// connection is a candidate for the protocols of all), people in a roster or lineup are matched in two passes in which
// a person claimed twice is a question for both rows, and every list in the plan is sorted by its key.
import { canonicalJson, opponentKey, ourTeamKey, venueKey } from "@/lib/sync/keys";
import { matchVenue } from "@/lib/sync/match/venues";
import { isAllowedLogoUrl, sameOrigin } from "@/lib/sync/registry";
import { groupObservations, observationsOf } from "@/lib/sync/group";
import { draft, planGroup, uniqueDrafts } from "@/lib/sync/solve/game";
import { matchRunRoster, planRoster } from "@/lib/sync/solve/roster";
import type {
  ConnectionRead, GameDecision, LogoWrite, ObservedGame, ProposalDraft, ReadState, RosterDecision, RunContext, RunPlan, RunRosterRow, SweepScope,
  SyncSnapshot,
} from "@/lib/sync/types";

type ReadOk = Extract<ConnectionRead, { state: "read" }>;

/** One read per connection (the first one given for a source id), by source id. */
function uniqueReads(reads: readonly ConnectionRead[]): ConnectionRead[] {
  const bySource = new Map<number, ConnectionRead>();
  for (const read of reads) if (!bySource.has(read.sourceId)) bySource.set(read.sourceId, read);
  return [...bySource.values()].sort((a, b) => a.sourceId - b.sourceId);
}

/**
 * A Viola list where no row has this connection's own entry cannot say anything about our games: it is asked "which
 * team is ours" and counts as partial (nothing disappears from it).
 */
function ourTeamMissing(read: ReadOk, snapshot: SyncSnapshot): boolean {
  const conn = snapshot.connections.find((candidate) => candidate.sourceId === read.sourceId);
  return conn?.type === "viola" && observationsOf(read, conn, snapshot).length === 0;
}

/** Read states, the run's roster rows matched (all connections first), and who the roster pages read whole list. */
export function buildRunContext(reads: readonly ConnectionRead[], snapshot: SyncSnapshot): RunContext {
  const ordered = uniqueReads(reads);
  const states = new Map<number, ReadState>();
  for (const conn of snapshot.connections) states.set(conn.sourceId, { state: "notInRun" });
  for (const read of ordered) {
    if (read.state !== "read") {
      states.set(read.sourceId, { state: read.state === "error" ? "error" : "notInRun" });
      continue;
    }
    states.set(read.sourceId, { state: "read", list: read.list === "full" && !ourTeamMissing(read, snapshot) ? "full" : "partial" });
  }
  const rosterRows = new Map<number, RunRosterRow[]>();
  const rosterListed = new Map<number, Set<number>>();
  for (const read of ordered) {
    if (read.state !== "read" || read.roster === null) continue;
    const conn = snapshot.connections.find((candidate) => candidate.sourceId === read.sourceId);
    if (!conn) continue;
    const rows = [...read.roster.rows].sort((a, b) => a.sequence - b.sequence);
    const matched = matchRunRoster(conn.entryId, conn.sourceId, rows, read.roster.complete, snapshot, conn.type);
    rosterRows.set(conn.entryId, [...(rosterRows.get(conn.entryId) ?? []), ...matched]);
    // Per player, not per entry: a page read whole that does not list a player says nothing about him (an empty page
    // lists nobody). Rows of a partly read page vouch for no one.
    if (read.roster.complete) {
      const listed = rosterListed.get(conn.entryId) ?? new Set<number>();
      for (const run of matched) if (run.playerId !== null) listed.add(run.playerId);
      rosterListed.set(conn.entryId, listed);
    }
  }
  const rawNumbers = new Map<number, Set<string>>();
  for (const read of ordered) {
    if (read.state !== "read") continue;
    rawNumbers.set(read.sourceId, new Set(read.games.flatMap((game) => (game.externalId === null ? [] : [game.externalId]))));
  }
  return { states, rosterRows, rosterListed, rawNumbers };
}

type WaitingGame = { date: string; time: string | null; home: string; away: string };

export function planRun(reads: readonly ConnectionRead[], snapshot: SyncSnapshot, now: number): RunPlan {
  const ordered = uniqueReads(reads);
  const context = buildRunContext(ordered, snapshot);
  const connections = new Map(snapshot.connections.map((conn) => [conn.sourceId, conn]));
  const groups = groupObservations(ordered, snapshot, context);
  const games: GameDecision[] = groups.map((group) => planGroup(group, snapshot, now));

  // Names the plan does not know: asked per connection that saw them, so each connection's questions are its own.
  const identity: ProposalDraft[] = [];
  // The games not yet stored that wait for each of these answers, by draft: «Noraidīt» lists them. Kept in `before`:
  // `after` is what a rejection is remembered by, and a changed list must not bring a rejected question back.
  const waiting = new Map<string, Map<string, WaitingGame>>();
  const draftKey = (proposal: ProposalDraft) => `${proposal.sourceId}|${proposal.kind}|${proposal.subjectKey}`;
  const ask = (proposal: ProposalDraft, game: ObservedGame, isNew: boolean) => {
    identity.push(proposal);
    const games = waiting.get(draftKey(proposal)) ?? new Map<string, WaitingGame>();
    if (isNew) {
      const entry = { date: game.date, time: game.time, home: game.home.name, away: game.away.name };
      games.set(canonicalJson(entry), entry);
    }
    waiting.set(draftKey(proposal), games);
  };
  for (const group of groups) {
    for (const { game, sides } of group.observations) {
      const conn = connections.get(game.sourceId)!;
      if (group.gameId === null) {
        sides.forEach((side, index) => {
          const observed = index === 0 ? game.home : game.away;
          const subjectKey = opponentKey(conn.sportKey, conn.type, observed.name);
          const after = { name: observed.name, externalId: observed.externalId, logoUrl: observed.logoUrl };
          if (side.kind === "unknown") ask(draft("unknown_opponent", { sourceId: conn.sourceId, gameId: null, subjectKey, before: null, after }), game, true);
          if (side.kind === "looksLikeUs") ask(draft("looks_like_us", { sourceId: conn.sourceId, gameId: null, subjectKey, before: null, after }), game, true);
          if (side.kind === "conflict") ask(draft("id_conflict", { sourceId: conn.sourceId, gameId: null, subjectKey, before: { byName: side.byName, byNumber: side.byNumber }, after }), game, true);
        });
      }
      const venue = matchVenue(game.venueText, snapshot.venues);
      if (game.venueText !== null && (venue.kind === "unknown" || venue.kind === "many")) {
        ask(draft("unknown_venue", { sourceId: conn.sourceId, gameId: null, subjectKey: venueKey(conn.type, game.venueText), before: null, after: { name: game.venueText } }), game, group.gameId === null);
      }
    }
  }
  identity.forEach((proposal, index) => {
    const games = [...(waiting.get(draftKey(proposal))?.values() ?? [])]
      .sort((a, b) => `${a.date} ${a.time ?? ""} ${a.home}`.localeCompare(`${b.date} ${b.time ?? ""} ${b.home}`));
    identity[index] = { ...proposal, before: { ...(proposal.before as object | null), games } };
  });
  for (const read of ordered) {
    if (read.state !== "read" || !ourTeamMissing(read, snapshot)) continue;
    const conn = connections.get(read.sourceId)!;
    identity.push(draft("our_team_unknown", { sourceId: conn.sourceId, gameId: null, subjectKey: ourTeamKey(conn.entryId), before: null, after: { teams: read.teams } }));
  }

  // Opponent logos from the lists: one address seen for the opponent, different from the stored one. Written on
  // their own (not with a game), so the write does not depend on any game being written or replanned. LFF goes first;
  // Viola only fills an empty logo or renews its own, so an opponent seen by both does not flip between the two.
  const logoWrites: LogoWrite[] = [];
  const seenLogos = (type: "lff" | "viola") => {
    const found = new Map<number, { urls: Set<string>; sourceIds: Set<number> }>();
    for (const group of groups) {
      for (const { game, sides } of group.observations) {
        if (game.sourceType !== type) continue;
        sides.forEach((side, index) => {
          const url = (index === 0 ? game.home : game.away).logoUrl;
          // An address the connection may not use is neither written nor proposed (registry.ts).
          if (side.kind !== "opponent" || url === null || !isAllowedLogoUrl(connections.get(game.sourceId)!, url)) return;
          const stored = snapshot.opponents.find((candidate) => candidate.id === side.opponentId);
          if (type === "viola" && stored?.logoPhotoId != null && !sameOrigin(stored.logoUrl, url)) return;
          const entry = found.get(side.opponentId) ?? { urls: new Set(), sourceIds: new Set() };
          entry.urls.add(url);
          entry.sourceIds.add(game.sourceId);
          found.set(side.opponentId, entry);
        });
      }
    }
    return found;
  };
  const logos = new Map([...seenLogos("viola"), ...seenLogos("lff")]);
  for (const [opponentId, { urls, sourceIds }] of [...logos].sort((a, b) => a[0] - b[0])) {
    const opponent = snapshot.opponents.find((candidate) => candidate.id === opponentId);
    if (!opponent || urls.size !== 1) continue;
    const [url] = urls;
    if (url === opponent.logoUrl) continue;
    const sourceId = Math.min(...sourceIds);
    const conn = connections.get(sourceId)!;
    if (opponent.logoManual) {
      identity.push(draft("logo_manual", { sourceId, gameId: null, subjectKey: opponentKey(conn.sportKey, conn.type, opponent.name), before: opponent.logoUrl, after: url }));
      continue;
    }
    logoWrites.push({ opponentId, sourceId, url, before: { logoUrl: opponent.logoUrl, logoPhotoId: opponent.logoPhotoId } });
  }

  const rosters: RosterDecision[] = [];
  for (const read of ordered) {
    if (read.state !== "read" || read.roster === null) continue;
    const conn = connections.get(read.sourceId)!;
    const runRows = (context.rosterRows.get(conn.entryId) ?? []).filter((row) => row.sourceId === conn.sourceId);
    rosters.push(planRoster(conn.entryId, conn.sourceId, conn.type, runRows, read.roster.complete, snapshot));
  }

  // What each connection read whole: only there may an unconfirmed open question be closed.
  const sweep: RunPlan["sweep"] = [];
  for (const read of ordered) {
    if (read.state !== "read") continue;
    const conn = connections.get(read.sourceId)!;
    const state = context.states.get(read.sourceId);
    const scopes: SweepScope[] = [];
    if (state?.state === "read" && state.list === "full") scopes.push({ kind: "list" });
    const protocolGames = new Set<number>();
    for (const group of groups) {
      if (group.gameId === null) continue;
      if (group.observations.some(({ game }) => game.sourceId === read.sourceId && game.protocol.kind === "read")) protocolGames.add(group.gameId);
    }
    for (const gameId of [...protocolGames].sort((a, b) => a - b)) scopes.push({ kind: "protocol", gameId });
    if (read.roster?.complete) scopes.push({ kind: "roster", entryId: conn.entryId });
    if (scopes.length > 0) sweep.push({ sourceId: read.sourceId, scopes });
  }

  for (const roster of rosters) roster.proposals = uniqueDrafts(roster.proposals);
  return {
    games, rosters: rosters.sort((a, b) => a.entryId - b.entryId || a.sourceId - b.sourceId), identity: uniqueDrafts(identity), sweep, logos: logoWrites,
    groups, states: context.states,
  };
}

export { planGroup };
