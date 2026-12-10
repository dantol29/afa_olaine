"use server";

import { revalidatePath, revalidateTag, updateTag } from "next/cache";

import {
  handleApply, handleCreateAll, handleRejectGroup, handleRestoreIgnored, handleSaveAnswers, handleStartRun, type HandlerEnv,
} from "@/lib/admin-sync/handlers";
import type { ActionOutcome } from "@/lib/admin-sync/outcome";
import { requireAdminSession } from "@/lib/auth";
import { PUBLIC_CONTENT_CACHE_TAG } from "@/lib/public-data-cache";
import { createRunDeps } from "@/lib/sync/run/server-deps";
import { PAGES_AFTER_WRITE, RUN_RESET_LAYOUTS } from "@/lib/write/audit-write";

// The Ielāde screens' actions: start a whole run or the check of one connection, answer or reject a proposal, save a
// batch of answers, return a deleted game to the sync. Thin: parse the input, call the sync's functions, turn the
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

const env: HandlerEnv = { afterCommit: resetSyncPages, createDeps: () => createRunDeps(resetRunPages) };

/** «Palaist ielādi tagad»: the whole run, as the schedule would start it. Answers at once; the result is in Vēsture. */
export async function startFullRun(): Promise<ActionOutcome> {
  await requireAdminSession();
  const outcome = await handleStartRun(undefined, env);
  refreshScreens();
  return outcome;
}

/** «Pārbaudīt tagad»: the check of one connection, with the same lock and the same run rows. */
export async function startSourceCheck(sourceId: number): Promise<ActionOutcome> {
  await requireAdminSession();
  const outcome = await handleStartRun(sourceId, env);
  refreshScreens();
  return outcome;
}

/** «Piemērot» of one proposal: `{ proposalId, version, draft? }`. */
export async function applyOne(input: unknown): Promise<ActionOutcome> {
  await requireAdminSession();
  const outcome = await handleApply(input, env);
  refreshScreens();
  return outcome;
}

/** «Noraidīt»: `{ items: [{ proposalId, version }] }` — every proposal the card stands for, in one transaction. */
export async function rejectGroup(input: unknown): Promise<ActionOutcome> {
  await requireAdminSession();
  const outcome = await handleRejectGroup(input, env);
  refreshScreens();
  return outcome;
}

/** «Saglabāt»: `{ items: [{ proposalId, version, draft }] }`, all or nothing. */
export async function saveAnswers(input: unknown): Promise<ActionOutcome> {
  await requireAdminSession();
  const outcome = await handleSaveAnswers(input, env);
  refreshScreens();
  return outcome;
}

/** «Izveidot visus jaunos»: `{ items: [{ proposalId, version }] }`; only unknown opponents and venues are answered. */
export async function createAllNew(input: unknown): Promise<ActionOutcome> {
  await requireAdminSession();
  const outcome = await handleCreateAll(input, env);
  refreshScreens();
  return outcome;
}

/** «Atgriezt» on Ieteikumi → Dzēstās spēles: the id of the remembered game; the next run creates the game again. */
export async function restoreDeletedGame(id: unknown): Promise<ActionOutcome> {
  await requireAdminSession();
  const outcome = await handleRestoreIgnored(id, env);
  refreshScreens();
  return outcome;
}
