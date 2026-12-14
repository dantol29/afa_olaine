import "server-only";

import { inArray } from "drizzle-orm";

import { db as siteDatabase } from "@/db/client";
import { games } from "@/db/schema";
import { parseAnswer, parseBatch, parseCreateAll, parseIgnoredGameId, parseRejectGroup, parseSaveCheck } from "@/lib/admin-input/sync-answers";
import { loadGameLines } from "@/lib/admin-sports-data";
import { loadWaitingGames } from "@/lib/admin-sync-data";
import { type ActionOutcome, answerOutcome, answersOutcome, OUTCOME_TEXTS, startOutcome } from "@/lib/admin-sync/outcome";
import { restoreIgnoredGame } from "@/lib/sync/ignored-games";
import { runSync } from "@/lib/sync/pipeline";
import { loadSourcePreview } from "@/lib/sync/preview/load";
import { formatFullDate } from "@/lib/date-display";
import { applyAnswers, applyProposal, type LeftOpen, readOpenProposals, rejectProposals, reopenProposal } from "@/lib/sync/proposals/answer";
import type { RunDeps } from "@/lib/sync/run/deps";
import { beginSave, keepSaveRefusal } from "@/lib/sync/run/live-progress";
import { readRunningSince } from "@/lib/sync/run/runs";
import { type Schedule, startSyncRun } from "@/lib/sync/run/start";
import { isInScheduledRun } from "@/lib/sync/run-scope";
import { readConnections } from "@/lib/sync/snapshot";
import type { Executor } from "@/lib/write/table-keys";

// What the Server Actions of the Ielāde screens do once the admin is known: parse the input, call the sync's functions,
// turn the result into a message. Kept apart from the actions (which need a request and a session) so tests can run
// them on a test database with recording dependencies.

export type HandlerEnv = {
  /** The signed-in person, so the environment is built for each request. */
  userId: number;
  db?: Executor;
  now?: () => number;
  /** The public cache reset after a committed answer. */
  afterCommit: () => void | Promise<void>;
  /** The dependencies of a started run (built fresh for each run). */
  createDeps: () => RunDeps;
  /** Where the work of a run goes after the answer (Next's `after`); tests collect it. */
  schedule?: Schedule;
};

const answerOptions = (env: HandlerEnv) => ({ userId: env.userId, afterCommit: env.afterCommit, db: env.db, now: env.now });

/** "31.05.2026, AFA Olaine – FK Paraugciems" of the games whose question an answer left open. */
async function gameNames(env: HandlerEnv, leftOpen: readonly LeftOpen[] | undefined): Promise<string[]> {
  if (!leftOpen?.length) return [];
  const lines = await loadGameLines(inArray(games.id, leftOpen.map((item) => item.gameId)), env.db ?? siteDatabase);
  return lines.map((line) => `${formatFullDate(line.date)}, ${line.home} – ${line.away}`);
}

/** «Piemērot» of one proposal: `{ proposalId, version, draft? }`. */
export async function handleApply(input: unknown, env: HandlerEnv): Promise<ActionOutcome> {
  const parsed = parseAnswer(input);
  if ("error" in parsed) return { ok: false, message: parsed.error };
  const result = await applyProposal(parsed.ok, answerOptions(env));
  return answerOutcome(result, false, await gameNames(env, "ok" in result ? result.leftOpen : undefined));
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
  const result = await applyAnswers(parsed.ok, answerOptions(env));
  return answersOutcome(result, "saved", await gameNames(env, "ok" in result ? result.ok.leftOpen : undefined));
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
  const outcome = startOutcome(await startSyncRun({ kind: "all" }, env.userId, deps, runSync, env.schedule), "all", env.now?.());
  return outcome.ok ? { ...outcome, sourceIds } : outcome;
}

export const NOTHING_WAITS_TEXT = "Spēles vairs negaida ielādi: lapa atjaunota.";

/** «Ielādēt spēles»: a run by hand of exactly the connections whose games wait; which ones is read here, not sent. */
export async function handleLoadWaiting(env: HandlerEnv): Promise<ActionOutcome> {
  const deps = env.createDeps();
  const waiting = await loadWaitingGames(deps.db);
  if (!waiting) return { ok: false, stale: true, message: NOTHING_WAITS_TEXT };
  const scope = { kind: "sources" as const, sourceIds: waiting.sourceIds };
  const outcome = startOutcome(await startSyncRun(scope, env.userId, deps, runSync, env.schedule), "all", env.now?.());
  return outcome.ok ? { ...outcome, sourceIds: waiting.sourceIds } : outcome;
}

/** «Izveidot spēles» and «Ielādēt vēlreiz» of the connect steps: a run by hand of that one connection. */
export async function handleLoadSource(input: unknown, env: HandlerEnv): Promise<ActionOutcome> {
  if (typeof input !== "number" || !Number.isSafeInteger(input)) return { ok: false, message: OUTCOME_TEXTS.invalidSource };
  const outcome = startOutcome(await startSyncRun({ kind: "sources", sourceIds: [input] }, env.userId, env.createDeps(), runSync, env.schedule), "all", env.now?.());
  return outcome.ok ? { ...outcome, sourceIds: [input] } : outcome;
}

/**
 * «Saglabāt» under the check of one connection: `{ sourceId, fingerprint }`. Refused at once while a run is going,
 * before the source is asked anything. Otherwise the list is read again; if it no longer
 * plans what the screen showed, nothing is written. Otherwise a run by hand of this connection starts with that read.
 */
export async function handleSaveCheck(input: unknown, env: HandlerEnv): Promise<ActionOutcome> {
  const parsed = parseSaveCheck(input);
  if (parsed === null) return { ok: false, message: OUTCOME_TEXTS.invalidSource };
  const done = beginSave(parsed.sourceId);
  try {
    const outcome = await saveCheck(parsed, env);
    keepSaveRefusal(parsed.sourceId, outcome.ok ? null : outcome.message);
    return outcome;
  } catch (error) {
    keepSaveRefusal(parsed.sourceId, "kļūda serverī");
    throw error;
  } finally {
    done();
  }
}

async function saveCheck({ sourceId, fingerprint }: { sourceId: number; fingerprint: string }, env: HandlerEnv): Promise<ActionOutcome> {
  const deps = env.createDeps();
  const since = await readRunningSince(deps.db, deps.now());
  if (since !== null) return startOutcome({ refused: "running", since }, "source", deps.now());
  const loaded = await loadSourcePreview(deps, sourceId);
  if (loaded.state === "gone") return { ok: false, message: OUTCOME_TEXTS.disabled };
  if (loaded.state === "error") return { ok: false, message: OUTCOME_TEXTS.unreadSource(loaded.error) };
  if (loaded.preview.fingerprint !== fingerprint) return { ok: false, stale: true, message: OUTCOME_TEXTS.stalePreview };
  const scope = { kind: "source" as const, sourceId, prepared: { read: loaded.read, fingerprint, requests: loaded.requests } };
  const outcome = startOutcome(await startSyncRun(scope, env.userId, deps, runSync, env.schedule), "source", env.now?.());
  return outcome.ok ? { ...outcome, sourceIds: [sourceId] } : outcome;
}

/** «Atgriezt» of a deleted game: forgets it, so the next run creates it again. */
export async function handleRestoreIgnored(input: unknown, env: HandlerEnv): Promise<ActionOutcome> {
  const id = parseIgnoredGameId(input);
  if (id === null) return { ok: false, message: OUTCOME_TEXTS.invalidIgnoredGame };
  return (await restoreIgnoredGame(id, env.userId, env.db))
    ? { ok: true, message: OUTCOME_TEXTS.restored }
    : { ok: false, stale: true, message: OUTCOME_TEXTS.alreadyRestored };
}
