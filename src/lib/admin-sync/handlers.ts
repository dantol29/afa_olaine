import "server-only";

import { db as siteDatabase } from "@/db/client";
import { parseAnswer, parseBatch, parseCreateAll, parseIgnoredGameId, parseRejectGroup, parseSaveCheck } from "@/lib/admin-input/sync-answers";
import { type ActionOutcome, answerOutcome, answersOutcome, OUTCOME_TEXTS, startOutcome } from "@/lib/admin-sync/outcome";
import { restoreIgnoredGame } from "@/lib/sync/ignored-games";
import { runSync } from "@/lib/sync/pipeline";
import { loadSourcePreview } from "@/lib/sync/preview/load";
import { applyAnswers, applyProposal, readOpenProposals, rejectProposals, reopenProposal } from "@/lib/sync/proposals/answer";
import type { RunDeps } from "@/lib/sync/run/deps";
import { readRunningSince } from "@/lib/sync/run/runs";
import { type Schedule, startSyncRun } from "@/lib/sync/run/start";
import { isInScheduledRun } from "@/lib/sync/run-scope";
import { readConnections } from "@/lib/sync/snapshot";
import type { Executor } from "@/lib/write/table-keys";

// What the Server Actions of the Ielāde screens do once the admin is known: parse the input, call the sync's functions,
// turn the result into a message. Kept apart from the actions (which need a request and a session) so tests can run
// them on a test database with recording dependencies.

export type HandlerEnv = {
  db?: Executor;
  now?: () => number;
  /** The public cache reset after a committed answer. */
  afterCommit: () => void | Promise<void>;
  /** The dependencies of a started run (built fresh for each run). */
  createDeps: () => RunDeps;
  /** Where the work of a run goes after the answer (Next's `after`); tests collect it. */
  schedule?: Schedule;
};

const answerOptions = (env: HandlerEnv) => ({ afterCommit: env.afterCommit, db: env.db, now: env.now });

/** «Piemērot» of one proposal: `{ proposalId, version, draft? }`. */
export async function handleApply(input: unknown, env: HandlerEnv): Promise<ActionOutcome> {
  const parsed = parseAnswer(input);
  if ("error" in parsed) return { ok: false, message: parsed.error };
  const { proposalId, version, choice } = parsed.ok;
  return answerOutcome(await applyProposal({ proposalId, version, choice }, answerOptions(env)));
}

/** «Noraidīt»: `{ items: [{ proposalId, version }] }`, every proposal the card stands for. */
export async function handleRejectGroup(input: unknown, env: HandlerEnv): Promise<ActionOutcome> {
  const parsed = parseRejectGroup(input);
  if ("error" in parsed) return { ok: false, message: parsed.error };
  return answersOutcome(await rejectProposals(parsed.ok, answerOptions(env)), "rejected");
}

/** «Atvērt no jauna» of a rejected proposal: `{ proposalId, version }`. */
export async function handleReopen(input: unknown, env: HandlerEnv): Promise<ActionOutcome> {
  const parsed = parseAnswer(input);
  if ("error" in parsed) return { ok: false, message: parsed.error };
  const result = await reopenProposal(parsed.ok, answerOptions(env));
  if ("ok" in result) return { ok: true, message: OUTCOME_TEXTS.reopened };
  return "refused" in result ? { ok: false, message: OUTCOME_TEXTS.reopenDisabled } : answerOutcome(result);
}

/** «Saglabāt»: `{ items: [{ proposalId, version, draft }] }`, all or nothing. */
export async function handleSaveAnswers(input: unknown, env: HandlerEnv): Promise<ActionOutcome> {
  const parsed = parseBatch(input);
  if ("error" in parsed) return { ok: false, message: parsed.error, proposalId: parsed.proposalId };
  return answersOutcome(await applyAnswers(parsed.ok, answerOptions(env)));
}

/** «Izveidot visus jaunos»: `{ items: [{ proposalId, version }] }`. */
export async function handleCreateAll(input: unknown, env: HandlerEnv): Promise<ActionOutcome> {
  const executor = env.db ?? siteDatabase;
  const views = await readOpenProposals(executor);
  const sportOf = new Map((await readConnections(executor)).map((conn) => [conn.sourceId, conn.sportId]));
  const parsed = parseCreateAll(input, views, sportOf);
  if ("error" in parsed) return { ok: false, message: parsed.error === "" ? OUTCOME_TEXTS.nothingToCreate : parsed.error };
  return answersOutcome(await applyAnswers(parsed.ok, answerOptions(env)), "created");
}

/** «Palaist ielādi tagad»: the same run the schedule starts. The answer names the run and the connections it reads. */
export async function handleStartRun(env: HandlerEnv): Promise<ActionOutcome> {
  const deps = env.createDeps();
  const sourceIds = (await readConnections(deps.db)).filter(isInScheduledRun).map((conn) => conn.sourceId);
  const outcome = startOutcome(await startSyncRun({ kind: "all" }, deps, runSync, env.schedule), "all", env.now?.());
  return outcome.ok ? { ...outcome, sourceIds } : outcome;
}

/**
 * «Saglabāt» under the check of one connection: `{ sourceId, fingerprint }`. Refused at once while a run is going,
 * before the source is asked anything. Otherwise the list is read again; if it no longer
 * plans what the screen showed, nothing is written. Otherwise a run by hand of this connection starts with that read.
 */
export async function handleSaveCheck(input: unknown, env: HandlerEnv): Promise<ActionOutcome> {
  const parsed = parseSaveCheck(input);
  if (parsed === null) return { ok: false, message: OUTCOME_TEXTS.invalidSource };
  const { sourceId, fingerprint } = parsed;
  const deps = env.createDeps();
  const since = await readRunningSince(deps.db, deps.now());
  if (since !== null) return startOutcome({ refused: "running", since }, "source", deps.now());
  const loaded = await loadSourcePreview(deps, sourceId);
  if (loaded.state === "gone") return { ok: false, message: OUTCOME_TEXTS.disabled };
  if (loaded.state === "error") return { ok: false, message: OUTCOME_TEXTS.unreadSource(loaded.error) };
  if (loaded.preview.fingerprint !== fingerprint) return { ok: false, stale: true, message: OUTCOME_TEXTS.stalePreview };
  const scope = { kind: "source" as const, sourceId, prepared: { read: loaded.read, fingerprint, requests: loaded.requests } };
  const outcome = startOutcome(await startSyncRun(scope, deps, runSync, env.schedule), "source", env.now?.());
  return outcome.ok ? { ...outcome, sourceIds: [sourceId] } : outcome;
}

/** «Atgriezt» of a deleted game: forgets it, so the next run creates it again. A service write, without the journal. */
export async function handleRestoreIgnored(input: unknown, env: HandlerEnv): Promise<ActionOutcome> {
  const id = parseIgnoredGameId(input);
  if (id === null) return { ok: false, message: OUTCOME_TEXTS.invalidIgnoredGame };
  return (await restoreIgnoredGame(id, env.db))
    ? { ok: true, message: OUTCOME_TEXTS.restored }
    : { ok: false, stale: true, message: OUTCOME_TEXTS.alreadyRestored };
}
