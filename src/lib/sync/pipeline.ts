import "server-only";

import {
  applyGameDecision, applyIdentityDrafts, applyLogo, applyOpponentPage, applyRosterDecision, applySweep, type ApplyOutcome, type ProposalOutcome,
} from "@/lib/sync/apply";
import { groupObservations, observationsOf } from "@/lib/sync/group";
import { buildRunContext, planGroup, planRun } from "@/lib/sync/plan";
import { buildSourcePreview } from "@/lib/sync/preview/source-preview";
import { type ProtocolListener, readConnectionList, readProtocols } from "@/lib/sync/read";
import type { RunDeps } from "@/lib/sync/run/deps";
import { failureName } from "@/lib/failure-name";
import { seasonYearWarning } from "@/lib/rules/warnings";
import { updateProgress } from "@/lib/sync/run/live-progress";
import { reasonText } from "@/lib/sync/run/reason";
import { createRequestLog, type RequestLog } from "@/lib/sync/run/requests";
import {
  beginSourceRun, finishSourceRun, RunExpiredError, type RunHandle, type SourceRunHandle, type SourceRunStatus,
} from "@/lib/sync/run/runs";
import { byHandSources, completeRun, type PreparedRead, type RunScope, type RunWork } from "@/lib/sync/run/start";
import { forRun, isInScheduledRun, observationKey, wantedProtocols } from "@/lib/sync/run-scope";
import { readConnections, readSyncSnapshot, readOpponentAttempts } from "@/lib/sync/snapshot";
import { planRoster } from "@/lib/sync/solve/roster";
import type {
  Connection, ConnectionRead, GameDecision, GameGroup, ObservedGame, RosterDecision, SweepScope, SyncSnapshot,
} from "@/lib/sync/types";
import { BasisChangedError } from "@/lib/write/write-basis";
import { collectOpponentPages, opponentBackfill } from "@/lib/sync/opponent-pages";
import { BUSY_RETRY_MS, isBusyError, withBusyRetry } from "@/lib/write/write-queue";

// The sync run: read everything, then decide, then write.
//   1. Every connection of the run, in source id order, gets its row and is read (all pages of its list). A whole run
//      takes the scheduled connections; a run by hand takes its own, scheduled or not, and sends no letter. A save
//      after the check on screen also uses the list the check read and writes nothing if that no longer plans the
//      same. A list that could not be read closes its row at once, so the run's page shows it while the rest goes on.
//   2. The database snapshot of what was read; then the protocol pages the run needs (new games, games without a
//      protocol, recent ones, ones whose score changed, ones with an open "read again"), decided against that snapshot.
//   3. The plan (pure). Nothing is written before every connection was read, so their order cannot matter.
//   4. The writes, each in its own short transaction: games, entry rosters, questions not tied to a game, logos. A
//      basis that changed since the snapshot (a manual edit in between, a row it points at merged away) makes the
//      pipeline re-read the snapshot and re-plan that game once; a second change skips it. SQLITE_BUSY from another
//      process is retried once. Any write that still fails ends only its connections as errors (and keeps their
//      questions from the sweep); the run goes on to its end, so the letter goes out and the lock is released. Only a
//      run that lost its right to write stops at once.
//   5. The sweep of unconfirmed open questions, only where the read was whole; then every connection row is closed
//      and the run completed (letter, totals). The starter resets the public caches once, after the work.
// Every request to a source is measured for the request log (run/requests.ts): written after each list, every few
// protocol pages and after a connection's last one, and the last rows with the 90-day clean-up just before the run is
// completed (while it may still write). The log never fails the run and never counts as changed data. What is being
// read at the moment is told to the run's page through the server's memory (run/live-progress.ts).

export { BUSY_RETRY_MS };
/** Protocol pages between two writes of the request log. */
export const LOG_FLUSH_PAGES = 5;
export const BUSY_TEXT = "datubāze aizņemta";
export const WRITE_FAILED_TEXT = "rakstīšanas kļūda";
export const OUR_TEAM_MISSING_TEXT = "mūsu komanda sarakstā nav atrasta";
export const SKIPPED_TEXT = "spēle izlaista: dati mainījās rakstīšanas laikā";
export const ROSTER_SKIPPED_TEXT = "sastāvs izlaists: dati mainījās";
export const TURNED_OFF_TEXT = "pieslēgums izslēgts darba laikā";
export const STALE_PREVIEW_TEXT = "dati mainījās pēc pārbaudes: nekas nav saglabāts";

type ReadOk = Extract<ConnectionRead, { state: "read" }>;

export const UNREAD_PROTOCOLS_TEXT = "protokoli nav nolasīti";

const UNREAD_REASON_TEXTS: Readonly<Record<string, string>> = {
  notThisPage: "cita lapa", notHtml: "nav HTML lapa", layoutUnknown: "nepazīstams lapas izkārtojums",
};
/** A parser's code in words; the fetcher's reasons (HTTP status, timeout, network) read as they are. */
const unreadReasonText = (reason: string) => (reason.startsWith("partial") ? "nolasīts daļēji" : UNREAD_REASON_TEXTS[reason] ?? reason);

/** «protokoli nav nolasīti: 3 (HTTP 404: 1, nolasīts daļēji: 2)»; null when every page asked for was read. */
function unreadProtocolsNote(read: ReadOk): string | null {
  const reasons = read.games.flatMap((game) => (game.protocol.kind === "unread" ? [unreadReasonText(game.protocol.reason)] : []));
  if (reasons.length === 0) return null;
  const counts = [...new Set(reasons)].sort().map((reason) => `${reason}: ${reasons.filter((other) => other === reason).length}`);
  return `${UNREAD_PROTOCOLS_TEXT}: ${reasons.length} (${counts.join(", ")})`;
}

/** What one connection's row will say at the end. */
type Tally = {
  conn: Connection; row: SourceRunHandle; status: SourceRunStatus; errorText: string | null; notes: Set<string>;
  /** Said last in the row, whatever its status; changes neither the status nor the letter. */
  yearWarning: string | null;
  added: number; changed: number; proposals: number;
};

type RunState = {
  run: RunHandle; deps: RunDeps; requests: RequestLog;
  /** The connections of a run by hand; null in a whole run. */
  byHand: readonly number[] | null;
  tallies: Map<number, Tally>;
  reads: ConnectionRead[];
  createdGameIds: Set<number>;
  /** Connections whose game or roster write was skipped: their whole-read scopes are not swept. */
  skippedLists: Set<number>;
  skippedRosters: Set<string>;
  /** Connections with a failed write or turned off during the run: nothing of theirs is swept. */
  noSweep: Set<number>;
  changedData: boolean;
};

function worsen(tally: Tally | undefined, status: "partial" | "error", note: string) {
  if (!tally) return;
  if (status === "error" || tally.status === "success") tally.status = status;
  tally.notes.add(note);
}

/** The snapshot of the run: its connections, the dates and numbers of everything it read. */
async function readSnapshotOf(state: RunState): Promise<SyncSnapshot> {
  const games = state.reads.flatMap((read) => (read.state === "read" ? read.games : []));
  return forRun(await readSyncSnapshot(state.deps.db, {
    sourceIds: [...state.tallies.keys()],
    dates: [...new Set(games.map((game) => game.date))].sort(),
    numbers: [...new Set(games.flatMap((game) => (game.externalId === null ? [] : [game.externalId])))].sort(),
  }), state.byHand ?? []);
}

/**
 * Reads of connections still enabled in this snapshot: a connection turned off meanwhile gives no consent any more,
 * and its questions are not swept on the strength of a read it no longer stands behind.
 */
function liveReads(state: RunState, snapshot: SyncSnapshot): ConnectionRead[] {
  return state.reads.filter((read) => {
    if (snapshot.connections.find((conn) => conn.sourceId === read.sourceId)?.enabled === true) return true;
    worsen(state.tallies.get(read.sourceId), "partial", TURNED_OFF_TEXT);
    state.noSweep.add(read.sourceId);
    return false;
  });
}

/** The groups of a fresh grouping that hold the same observations (or, for a game seen by nobody, the same game). */
function sameGroups(original: GameGroup, fresh: readonly GameGroup[]): GameGroup[] {
  if (original.observations.length === 0) return fresh.filter((group) => group.key === original.key);
  const keys = new Set(original.observations.map(({ game }) => observationKey(game)));
  return fresh.filter((group) => group.observations.some(({ game }) => keys.has(observationKey(game))));
}

function countProposals(state: RunState, outcomes: readonly ProposalOutcome[], fallback: number) {
  for (const { sourceId, outcome } of outcomes) {
    if (outcome !== "created") continue;
    const tally = state.tallies.get(sourceId) ?? state.tallies.get(fallback);
    if (tally) tally.proposals += 1;
  }
}

function countOutcome(state: RunState, actor: number, outcome: ApplyOutcome) {
  const tally = state.tallies.get(actor);
  if (tally) {
    tally.added += outcome.added;
    if (outcome.changed) tally.changed += 1;
  }
  if (outcome.gameId !== null && outcome.added > 0) state.createdGameIds.add(outcome.gameId);
  if (outcome.wroteData) state.changedData = true;
  countProposals(state, outcome.proposals, actor);
}

/**
 * A write that failed for good (SQLITE_BUSY twice, or anything else but a lost right to write): the connections it
 * was for end as errors, none of their questions is swept, the run goes on.
 */
function failConnections(state: RunState, sourceIds: Iterable<number>, error: unknown) {
  if (error instanceof RunExpiredError) throw error;
  const busy = isBusyError(error);
  const ids = [...sourceIds];
  if (!busy) console.error("Sync write failed", { runId: state.run.runId, sourceIds: ids, failure: failureName(error) });
  for (const sourceId of ids) {
    worsen(state.tallies.get(sourceId), "error", busy ? BUSY_TEXT : WRITE_FAILED_TEXT);
    state.noSweep.add(sourceId);
  }
}

/** One write with its busy retry: written, refused because its basis changed, or failed (already recorded). */
async function attemptWrite(state: RunState, sourceIds: Iterable<number>, work: () => Promise<void>): Promise<"written" | "basisChanged" | "failed"> {
  try {
    await withBusyRetry(work);
    return "written";
  } catch (error) {
    if (error instanceof BasisChangedError) return "basisChanged";
    failConnections(state, sourceIds, error);
    return "failed";
  }
}

const decisionIsEmpty = (decision: GameDecision) =>
  decision.writes.length + decision.proposals.length + decision.seen.length + decision.close.length + (decision.applied?.length ?? 0) + (decision.expired?.length ?? 0) === 0;

async function writeGame(state: RunState, decision: GameDecision, group: GameGroup, snapshot: SyncSnapshot): Promise<void> {
  const ctx = { deps: state.deps, run: state.run, createdGameIds: state.createdGameIds };
  const involved = [...new Set([...group.connections, decision.actorSourceId])];
  const first = await attemptWrite(state, involved, async () => {
    countOutcome(state, decision.actorSourceId, await applyGameDecision(decision, { ...ctx, snapshot }));
  });
  if (first !== "basisChanged") return;
  // The basis changed (a manual edit, a game created meanwhile, a row merged away): regroup against a fresh snapshot
  // and decide again once.
  const fresh = await readSnapshotOf(state);
  const reads = liveReads(state, fresh);
  const regrouped = sameGroups(group, groupObservations(reads, fresh, buildRunContext(reads, fresh)));
  for (const freshGroup of regrouped) {
    const again = planGroup(freshGroup, fresh, state.deps.now());
    if (decisionIsEmpty(again)) continue;
    await state.deps.checkpoint(`write:${freshGroup.key}|again`);
    const sourceIds = [...new Set([...involved, ...freshGroup.connections])];
    const second = await attemptWrite(state, sourceIds, async () => {
      countOutcome(state, again.actorSourceId, await applyGameDecision(again, { ...ctx, snapshot: fresh }));
    });
    if (second !== "basisChanged") continue;
    for (const sourceId of sourceIds) {
      worsen(state.tallies.get(sourceId), "partial", SKIPPED_TEXT);
      state.skippedLists.add(sourceId);
    }
  }
}

async function writeRoster(state: RunState, decision: RosterDecision): Promise<void> {
  const ctx = { deps: state.deps, run: state.run };
  const scopeKey = `${decision.sourceId}|${decision.entryId}`;
  const write = (rosterDecision: RosterDecision) => async () => {
    countOutcome(state, decision.sourceId, await applyRosterDecision(rosterDecision, ctx));
  };
  const first = await attemptWrite(state, [decision.sourceId], write(decision));
  if (first === "failed") state.skippedRosters.add(scopeKey);
  if (first !== "basisChanged") return;
  const fresh = await readSnapshotOf(state);
  const reads = liveReads(state, fresh);
  const read = reads.find((candidate): candidate is ReadOk => candidate.sourceId === decision.sourceId && candidate.state === "read");
  const conn = fresh.connections.find((candidate) => candidate.sourceId === decision.sourceId);
  if (!read?.roster || !conn) {
    // Turned off meanwhile (or no longer readable as a roster): nothing is written, nothing of it is swept.
    state.skippedRosters.add(scopeKey);
    return;
  }
  const context = buildRunContext(reads, fresh);
  const runRows = (context.rosterRows.get(conn.entryId) ?? []).filter((row) => row.sourceId === conn.sourceId);
  const again = planRoster(conn.entryId, conn.sourceId, conn.type, runRows, read.roster.complete, fresh);
  await state.deps.checkpoint(`write:roster:${decision.entryId}|${decision.sourceId}|again`);
  const second = await attemptWrite(state, [decision.sourceId], write(again));
  if (second === "written") return;
  if (second === "basisChanged") worsen(state.tallies.get(decision.sourceId), "partial", ROSTER_SKIPPED_TEXT);
  state.skippedRosters.add(scopeKey);
}

/** The run's progress and request log around each protocol page of one connection. */
function protocolListener(state: RunState, sourceId: number): ProtocolListener {
  let read = 0;
  return {
    before(game) {
      updateProgress(state.run.runId, (progress) => {
        progress.current = { kind: "protocol", sourceId, game: `${game.home.name} – ${game.away.name}`, date: game.date };
      });
    },
    async after() {
      updateProgress(state.run.runId, (progress) => {
        const source = progress.sources.find((candidate) => candidate.sourceId === sourceId);
        if (source) source.protocolsRead += 1;
      });
      read += 1;
      if (read % LOG_FLUSH_PAGES === 0) await state.requests.flush();
    },
  };
}

/** Steps 2 to 5 after the snapshot: the protocol pages, the plan, the writes and the sweep. */
async function carryOut(state: RunState, snapshot: SyncSnapshot): Promise<void> {
  const { run, deps } = state;
  // 2. The protocol pages the run needs.
  const wanted = wantedProtocols(state.reads, snapshot, deps.now());
  const wants = (sourceId: number) => (game: ObservedGame) => game.protocolUrl !== null && wanted.get(sourceId)?.has(game.protocolUrl) === true;
  // Pages read only for the opponent are chosen from the lists as read and never join state.reads: nothing of them
  // reaches the plan, the connection's row or the letter.
  const listReads = [...state.reads];
  const scheduled = (sourceId: number) => isInScheduledRun(state.tallies.get(sourceId)!.conn);
  // The opponent is extra: whatever goes wrong with its records, our games are still loaded.
  let backfill = new Map<number, Set<string>>();
  try {
    const attempts = await readOpponentAttempts(deps.db, state.reads.map((read) => read.sourceId).filter(scheduled));
    backfill = opponentBackfill(state.reads, snapshot, wanted, attempts, scheduled, deps.now());
  } catch (error) {
    console.error("Sync opponent attempts not read", { runId: run.runId, failure: failureName(error) });
  }
  // Every page still to come is counted before the first one is asked for, so the percent shown is of the whole.
  updateProgress(run.runId, (progress) => {
    progress.step = "protocols";
    progress.current = null;
    for (const source of progress.sources) {
      const read = state.reads.find((candidate) => candidate.sourceId === source.sourceId);
      source.protocols = read?.state === "read" ? read.games.filter(wants(source.sourceId)).length : 0;
    }
  });
  // One connection after another, like the lists: the source sees one request at a time.
  for (const [index, read] of state.reads.entries()) {
    if (read.state !== "read" || !wanted.has(read.sourceId)) continue;
    const conn = state.tallies.get(read.sourceId)!.conn;
    const withProtocols = await readProtocols(
      conn, read, deps.fetcher, wants(conn.sourceId), state.requests.observerFor(conn.sourceId), protocolListener(state, conn.sourceId),
    );
    state.reads[index] = withProtocols;
    const unread = unreadProtocolsNote(withProtocols);
    if (unread !== null) worsen(state.tallies.get(read.sourceId), "partial", unread);
    await state.requests.flush();
  }
  updateProgress(run.runId, (progress) => {
    progress.step = "writing";
    progress.current = null;
  });

  // 3. The plan.
  const now = deps.now();
  const plan = planRun(state.reads, snapshot, now);
  const groups = new Map(plan.groups.map((group) => [group.key, group]));
  // A list read whole that the plan still cannot take as whole (a Viola list where no row is our team) is partial
  // too; a list already partial when read got its note above.
  for (const read of state.reads) {
    const readState = plan.states.get(read.sourceId);
    if (read.state === "read" && read.list === "full" && readState?.state === "read" && readState.list === "partial") {
      worsen(state.tallies.get(read.sourceId), "partial", OUR_TEAM_MISSING_TEXT);
    }
  }
  await deps.checkpoint("planned");

  // 4. The writes.
  for (const decision of plan.games) {
    if (decisionIsEmpty(decision)) continue;
    await deps.checkpoint(`write:${decision.groupKey}`);
    await writeGame(state, decision, groups.get(decision.groupKey)!, snapshot);
  }
  for (const roster of plan.rosters) {
    if (roster.writes.length + roster.proposals.length === 0) continue;
    await deps.checkpoint(`write:roster:${roster.entryId}|${roster.sourceId}`);
    await writeRoster(state, roster);
  }
  if (plan.identity.length > 0) {
    await deps.checkpoint("write:identity");
    const sourceIds = new Set(plan.identity.map((draft) => draft.sourceId));
    await attemptWrite(state, sourceIds, async () => {
      countProposals(state, await applyIdentityDrafts(plan.identity, { deps, run }), plan.identity[0].sourceId);
    });
  }
  for (const logo of plan.logos) {
    await deps.checkpoint(`write:logo:${logo.opponentId}`);
    await attemptWrite(state, [logo.sourceId], async () => {
      if (!(await applyLogo(logo, { deps, run }))) return;
      state.changedData = true;
      const tally = state.tallies.get(logo.sourceId);
      if (tally) tally.changed += 1;
    });
  }

  // 5. The sweep: only scopes read whole, none of a connection whose write was skipped or failed, and none of a
  //    connection turned off since (checked again inside the sweep's own transaction).
  for (const { sourceId, scopes } of plan.sweep) {
    if (state.noSweep.has(sourceId)) continue;
    const kept = scopes.filter((sweepScope: SweepScope) => {
      if (sweepScope.kind === "roster") return !state.skippedRosters.has(`${sourceId}|${sweepScope.entryId}`);
      return !state.skippedLists.has(sourceId);
    });
    if (kept.length === 0) continue;
    await deps.checkpoint(`write:sweep:${sourceId}`);
    await attemptWrite(state, [sourceId], async () => {
      if ((await applySweep(sourceId, kept, { deps, run })) === null) worsen(state.tallies.get(sourceId), "partial", TURNED_OFF_TEXT);
    });
  }

  // Last: everything of our own is written and swept before the pages read only for the opponent.
  const opponentReads: ConnectionRead[] = [];
  for (const read of listReads) {
    const pages = backfill.get(read.sourceId);
    if (read.state !== "read" || !pages) continue;
    const conn = state.tallies.get(read.sourceId)!.conn;
    try {
      opponentReads.push(await readProtocols(
        conn, read, deps.fetcher, (game) => game.protocolUrl !== null && pages.has(game.protocolUrl), state.requests.observerFor(conn.sourceId),
      ));
      await state.requests.flush();
    } catch (error) {
      if (error instanceof RunExpiredError) throw error;
      console.error("Sync opponent pages not read", { runId: run.runId, sourceId: conn.sourceId, failure: failureName(error) });
    }
  }

  // Opponents' lineups and coaches: service copies of the pages, after the game writes so a game created now has its
  // link. A failure is logged only: it changes neither the connection's row nor the letter.
  for (const page of collectOpponentPages([...state.reads, ...opponentReads], snapshot)) {
    await deps.checkpoint(`write:opponent:${page.sourceId}|${page.externalId}`);
    try {
      await withBusyRetry(() => applyOpponentPage(page, state.tallies.get(page.sourceId)!.conn.entryId, { deps, run }));
    } catch (error) {
      if (error instanceof RunExpiredError) throw error;
      console.error("Sync opponent page not written", { runId: run.runId, sourceId: page.sourceId, failure: failureName(error) });
    }
  }
}

/** The list the check on screen read, instead of reading it again; its requests go to this run's log. */
function takePrepared(state: RunState, prepared: PreparedRead): PreparedRead["read"] {
  const observe = state.requests.observerFor(prepared.read.sourceId);
  for (const measure of prepared.requests) observe(measure);
  return prepared.read;
}

/** Whether the list of the check, set against the database as it is now, plans what the screen showed. */
function isStale(state: RunState, prepared: PreparedRead, snapshot: SyncSnapshot): boolean {
  const conn = snapshot.connections.find((candidate) => candidate.sourceId === prepared.read.sourceId);
  return !conn || buildSourcePreview(conn, prepared.read, snapshot, state.deps.now()).fingerprint !== prepared.fingerprint;
}

/** The season-year warning of every connection read: of our games only, not the others its list shows. */
function noteYearWarnings(state: RunState, snapshot: SyncSnapshot) {
  for (const read of state.reads) {
    const tally = state.tallies.get(read.sourceId);
    if (!tally || read.state !== "read") continue;
    const dates = observationsOf(read, tally.conn, snapshot).map(({ game }) => game.date);
    tally.yearWarning = seasonYearWarning(dates, tally.conn.seasonName);
  }
}

/** Closes the row of one connection with what its tally says. */
async function closeSourceRow(state: RunState, tally: Tally): Promise<void> {
  const errorText = reasonText([
    ...(tally.errorText === null ? [] : [tally.errorText]), ...tally.notes, ...(tally.yearWarning === null ? [] : [tally.yearWarning]),
  ]);
  try {
    await withBusyRetry(() => finishSourceRun(state.deps, state.run, tally.row, {
      status: tally.status, addedCount: tally.added, autoChangedCount: tally.changed, proposalsCount: tally.proposals,
      ...(errorText !== "" ? { errorText } : {}),
    }));
  } catch (error) {
    // The run's own closing marks a row left running as an error; the other rows and the letter still go.
    if (error instanceof RunExpiredError) throw error;
    console.error("Sync connection row could not be closed", { runId: state.run.runId, sourceId: tally.conn.sourceId, failure: failureName(error) });
  }
}

/** A connection whose row could not be started: a row with the error, so the run and its letter show it. */
async function recordUnstarted(state: RunState, sourceId: number, cause: unknown) {
  const busy = isBusyError(cause);
  if (!busy) console.error("Sync connection row could not be started", { runId: state.run.runId, sourceId, failure: failureName(cause) });
  try {
    // A row started but not finished here is closed as an error by the run's own closing.
    const row = await withBusyRetry(() => beginSourceRun(state.deps, state.run, sourceId));
    await withBusyRetry(() => finishSourceRun(state.deps, state.run, row, {
      status: "error", addedCount: 0, autoChangedCount: 0, proposalsCount: 0, errorText: busy ? BUSY_TEXT : WRITE_FAILED_TEXT,
    }));
  } catch (error) {
    if (error instanceof RunExpiredError) throw error;
    console.error("Sync connection row could not be written", { runId: state.run.runId, sourceId, failure: failureName(error) });
  }
}

/** The label of a connection in the letter: its entry and source type. */
function labelsOf(snapshot: SyncSnapshot | null, tallies: Map<number, Tally>): Map<number, string> {
  const labels = new Map<number, string>();
  for (const { conn } of tallies.values()) {
    const entry = snapshot?.entries.find((candidate) => candidate.id === conn.entryId);
    labels.set(conn.sourceId, `${entry?.name ?? `Pieteikums ${conn.entryId}`} (${conn.type.toUpperCase()})`);
  }
  return labels;
}

/**
 * The work of one run (`RunWork`): reads, plans, writes, sweeps, closes every connection row and completes the run
 * (letter and totals). Reports whether club data changed, so the starter resets the caches once. A run whose right to
 * write has gone stops at once (RunExpiredError): its rows are closed by the next lock.
 */
export const runSync: RunWork = async (run: RunHandle, scope: RunScope, deps: RunDeps) => {
  const byHand = byHandSources(scope);
  const prepared = scope.kind === "source" ? scope.prepared : undefined;
  const all = await readConnections(deps.db, byHand === null ? undefined : byHand);
  const inRun = all.filter((conn) => (byHand === null ? isInScheduledRun(conn) : conn.enabled)).sort((a, b) => a.sourceId - b.sourceId);
  const state: RunState = {
    run, deps, byHand, requests: createRequestLog(deps, run), tallies: new Map(), reads: [], createdGameIds: new Set(),
    skippedLists: new Set(), skippedRosters: new Set(), noSweep: new Set(), changedData: false,
  };

  // 1. Read every connection's list.
  updateProgress(run.runId, (progress) => {
    progress.sources = inRun.map((conn) => ({ sourceId: conn.sourceId, listRead: false, protocols: 0, protocolsRead: 0 }));
  });
  const unstarted: { sourceId: number; error: unknown }[] = [];
  for (const conn of inRun) {
    let row: SourceRunHandle;
    try {
      row = await withBusyRetry(() => beginSourceRun(deps, run, conn.sourceId));
    } catch (error) {
      // Without its row the connection is not read in this run; its row is written as an error at the end.
      if (error instanceof RunExpiredError) throw error;
      unstarted.push({ sourceId: conn.sourceId, error });
      continue;
    }
    const tally: Tally = { conn, row, status: "success", errorText: null, notes: new Set(), yearWarning: null, added: 0, changed: 0, proposals: 0 };
    state.tallies.set(conn.sourceId, tally);
    const listPage = (page: number, pages: number | null) => updateProgress(run.runId, (progress) => {
      progress.current = { kind: "list", sourceId: conn.sourceId, page, pages };
    });
    listPage(1, null);
    await deps.checkpoint(`read:${conn.sourceId}`);
    const read = prepared ? takePrepared(state, prepared) : await readConnectionList(conn, deps.fetcher, state.requests.observerFor(conn.sourceId), listPage);
    updateProgress(run.runId, (progress) => {
      const source = progress.sources.find((candidate) => candidate.sourceId === conn.sourceId);
      if (source) source.listRead = true;
    });
    await state.requests.flush();
    state.reads.push(read);
    if (read.state === "error") {
      tally.status = "error";
      tally.errorText = read.error;
      await closeSourceRow(state, tally);
    } else if (read.list === "partial" || read.problems.length > 0) {
      // A list not read whole, a roster read in part, a game number repeated in the list: read, but not all of it.
      worsen(tally, "partial", read.problems.join("; ") || "saraksts nolasīts daļēji");
    }
  }

  let snapshot: SyncSnapshot | null = null;
  if (state.reads.some((read) => read.state === "read")) {
    snapshot = await readSnapshotOf(state);
    noteYearWarnings(state, snapshot);
    if (prepared && isStale(state, prepared, snapshot)) worsen(state.tallies.get(prepared.read.sourceId), "partial", STALE_PREVIEW_TEXT);
    else await carryOut(state, snapshot);
  }

  for (const tally of state.tallies.values()) {
    await deps.checkpoint(`write:finish:${tally.conn.sourceId}`);
    // A row already closed (its list was not read) stays as it is: only running rows are finished.
    await closeSourceRow(state, tally);
  }
  for (const { sourceId, error } of unstarted) await recordUnstarted(state, sourceId, error);
  await state.requests.flush();
  await state.requests.prune();
  // A save by hand was watched on screen: no letter for it.
  await completeRun(deps, run, labelsOf(snapshot, state.tallies), { letter: byHand === null });
  return { changedData: state.changedData };
};
