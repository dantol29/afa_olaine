import "server-only";

import { db as siteDatabase } from "@/db/client";
import { parseAnswer, parseBatch, parseCreateAll, parseIgnoredGameId, parseRejectGroup, parseSourceId } from "@/lib/admin-input/sync-answers";
import { type ActionOutcome, answerOutcome, answersOutcome, OUTCOME_TEXTS, startOutcome } from "@/lib/admin-sync/outcome";
import { restoreIgnoredGame } from "@/lib/sync/ignored-games";
import { runSync } from "@/lib/sync/pipeline";
import { applyAnswers, applyProposal, readOpenProposals, rejectProposals } from "@/lib/sync/proposals/answer";
import type { RunDeps } from "@/lib/sync/run/deps";
import { type Schedule, startSyncRun } from "@/lib/sync/run/start";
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

/** «Palaist ielādi tagad» (no `sourceId`) and «Pārbaudīt tagad» (one connection). */
export async function handleStartRun(sourceId: unknown, env: HandlerEnv): Promise<ActionOutcome> {
  if (sourceId === undefined) return startOutcome(await startSyncRun({ kind: "all" }, env.createDeps(), runSync, env.schedule), "all", env.now?.());
  const id = parseSourceId(sourceId);
  if (id === null) return { ok: false, message: OUTCOME_TEXTS.invalidSource };
  return startOutcome(await startSyncRun({ kind: "source", sourceId: id }, env.createDeps(), runSync, env.schedule), "source", env.now?.());
}

/** «Atgriezt» of a deleted game: forgets it, so the next run creates it again. A service write, without the journal. */
export async function handleRestoreIgnored(input: unknown, env: HandlerEnv): Promise<ActionOutcome> {
  const id = parseIgnoredGameId(input);
  if (id === null) return { ok: false, message: OUTCOME_TEXTS.invalidIgnoredGame };
  return (await restoreIgnoredGame(id, env.db))
    ? { ok: true, message: OUTCOME_TEXTS.restored }
    : { ok: false, stale: true, message: OUTCOME_TEXTS.alreadyRestored };
}
