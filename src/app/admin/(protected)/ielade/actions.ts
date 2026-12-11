"use server";

import { revalidatePath, revalidateTag, updateTag } from "next/cache";

import { requireAdmin } from "@/lib/admin-session";
import {
  handleApply, handleCreateAll, handleLoadSource, handleLoadWaiting, handleRejectGroup, handleReopen, handleRestoreIgnored, handleSaveAnswers, handleSaveCheck, handleStartRun, type HandlerEnv,
} from "@/lib/admin-sync/handlers";
import type { ActionOutcome } from "@/lib/admin-sync/outcome";
import { type GoalsComparison, loadGoalsComparison } from "@/lib/admin-sync-data";
import { PUBLIC_CONTENT_CACHE_TAG } from "@/lib/public-data-cache";
import { createRunDeps } from "@/lib/sync/run/server-deps";
import { PAGES_AFTER_WRITE, RUN_RESET_LAYOUTS } from "@/lib/write/audit-write";

// The Ielāde screens' actions: start a whole run, save the checked list of one connection, compare goals with LFF,
// answer or reject a proposal, save a batch of answers, return a deleted game to the sync. Thin: parse the input, call the sync's functions, turn the
// result into a message. The public pages are reset the same way a championship edit does, because an answer may
// create a game.

function resetPaths() {
  for (const path of PAGES_AFTER_WRITE) revalidatePath(path);
  for (const layout of RUN_RESET_LAYOUTS) revalidatePath(layout, "layout");
}

/** After a committed answer, inside the request of the action: the tag expires at once (`updateTag`: Server Actions only). */
function resetSyncPages() {
  updateTag(PUBLIC_CONTENT_CACHE_TAG);
  resetPaths();
}

/**
 * At the end of a run, called from `after()`: `updateTag` refuses to run outside the request of a Server Action (and in
 * a route handler), `revalidateTag` has no such check; `{ expire: 0 }` expires the tag at once, as `updateTag` does.
 * A route handler (the schedule's address) uses this same function.
 */
function resetRunPages() {
  revalidateTag(PUBLIC_CONTENT_CACHE_TAG, { expire: 0 });
  resetPaths();
}

function refreshScreens() {
  revalidatePath("/admin/ielade", "layout");
  revalidatePath("/admin", "page");
}

/** Built for each request: it names the signed-in person. */
const envFor = (userId: number): HandlerEnv => ({ userId, afterCommit: resetSyncPages, createDeps: () => createRunDeps(resetRunPages) });

/** «Palaist ielādi tagad»: the whole run, as the schedule would start it. Answers at once with the run's number. */
export async function startFullRun(): Promise<ActionOutcome> {
  const user = await requireAdmin();
  const outcome = await handleStartRun(envFor(user.id));
  refreshScreens();
  return outcome;
}

/** «Ielādēt spēles»: reads the connections whose games wait only for a load. */
export async function loadWaitingGamesNow(): Promise<ActionOutcome> {
  const user = await requireAdmin();
  const outcome = await handleLoadWaiting(envFor(user.id));
  refreshScreens();
  return outcome;
}

/** «Izveidot spēles» and «Ielādēt vēlreiz» of the connect steps: reads that one connection. */
export async function loadConnectionNow(sourceId: number): Promise<ActionOutcome> {
  const user = await requireAdmin();
  const outcome = await handleLoadSource(sourceId, envFor(user.id));
  refreshScreens();
  return outcome;
}

/**
 * «Saglabāt» under a check: `{ sourceId, fingerprint }`. No refresh here: it would read the source once more for the
 * check's own page, which is left for the run's page (or reloaded by the screen when the check is out of date).
 */
export async function saveSourceCheck(input: unknown): Promise<ActionOutcome> {
  const user = await requireAdmin();
  return handleSaveCheck(input, envFor(user.id));
}

/** «Salīdzināt vārtus ar LFF»: reads the team page now; nothing is written. */
export async function compareGoalsWithLff(sourceId: number): Promise<GoalsComparison> {
  await requireAdmin();
  if (!Number.isSafeInteger(sourceId)) return { error: "Pieslēgums nav norādīts." };
  return loadGoalsComparison(sourceId);
}

/** «Piemērot» of one proposal: `{ proposalId, version, draft? }`. */
export async function applyOne(input: unknown): Promise<ActionOutcome> {
  const user = await requireAdmin();
  const outcome = await handleApply(input, envFor(user.id));
  refreshScreens();
  return outcome;
}

/** «Noraidīt»: `{ items: [{ proposalId, version }] }` — every proposal the card stands for, in one transaction. */
export async function rejectGroup(input: unknown): Promise<ActionOutcome> {
  const user = await requireAdmin();
  const outcome = await handleRejectGroup(input, envFor(user.id));
  refreshScreens();
  return outcome;
}

/** «Atvērt no jauna» on Ieteikumi → Slēgtie: `{ proposalId, version }` of a rejected proposal. */
export async function reopenRejected(input: unknown): Promise<ActionOutcome> {
  const user = await requireAdmin();
  const outcome = await handleReopen(input, envFor(user.id));
  refreshScreens();
  return outcome;
}

/** «Saglabāt»: `{ items: [{ proposalId, version, draft }] }`, all or nothing. */
export async function saveAnswers(input: unknown): Promise<ActionOutcome> {
  const user = await requireAdmin();
  const outcome = await handleSaveAnswers(input, envFor(user.id));
  refreshScreens();
  return outcome;
}

/** «Izveidot visus jaunos»: `{ items: [{ proposalId, version }] }`; only unknown opponents and venues are answered. */
export async function createAllNew(input: unknown): Promise<ActionOutcome> {
  const user = await requireAdmin();
  const outcome = await handleCreateAll(input, envFor(user.id));
  refreshScreens();
  return outcome;
}

/** «Atgriezt» on Ieteikumi → Dzēstās spēles: the id of the remembered game; the next run creates the game again. */
export async function restoreDeletedGame(id: unknown): Promise<ActionOutcome> {
  const user = await requireAdmin();
  const outcome = await handleRestoreIgnored(id, envFor(user.id));
  refreshScreens();
  return outcome;
}
