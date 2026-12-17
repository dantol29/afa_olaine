"use server";

import { revalidatePath, updateTag } from "next/cache";
import { redirect } from "next/navigation";

import { db } from "@/db/client";
import { currentDeleteBlocker } from "@/lib/admin-delete-blockers";
import type { PlayerMergePlan } from "@/lib/admin-merge/player-merge-plan";
import { savedHref } from "@/lib/admin-saved";
import { requireAdmin } from "@/lib/admin-session";
import { PUBLIC_CONTENT_CACHE_TAG } from "@/lib/public-data-cache";
import { PAGES_AFTER_WRITE } from "@/lib/write/audit-write";

import { mergedProfilePaths, mergePlayers as mergePlayerRows, planPlayerMerge as planPlayerMergeRows } from "./player-merge-writes";
import { addPlayerAlias, deletePlayer as deletePlayerRow, deletePlayerAlias, savePlayer, setPlayersStatus } from "./player-writes";

/**
 * Runs after a committed write. Players show on /speletaji/<id>, on team pages (/komanda, /akademija, /futzals), in
 * search and the sitemap, so the whole site is reset, then the admin screens that list players.
 */
function resetPlayerPages() {
  updateTag(PUBLIC_CONTENT_CACHE_TAG);
  for (const path of PAGES_AFTER_WRITE) revalidatePath(path);
  revalidatePath("/", "layout");
  revalidatePath("/admin/speletaji", "layout");
  revalidatePath("/admin/komandas", "layout");
  revalidatePath("/admin/vadiba", "layout");
}

type FormState = { error?: string } | undefined;

export async function createPlayer(_prevState: FormState, formData: FormData) {
  const user = await requireAdmin();
  const result = await savePlayer(null, formData, { userId: user.id, afterCommit: resetPlayerPages });
  if ("error" in result) return result;
  redirect(savedHref(`/admin/speletaji/${result.ok.id}`));
}

export async function updatePlayer(id: number, _prevState: FormState, formData: FormData) {
  const user = await requireAdmin();
  const result = await savePlayer(id, formData, { userId: user.id, afterCommit: resetPlayerPages });
  if ("error" in result) return result;
  redirect(savedHref("/admin/speletaji"));
}

export async function updatePlayersStatus(_prevState: { error?: string; message?: string } | undefined, formData: FormData) {
  const user = await requireAdmin();
  const result = await setPlayersStatus(formData, { userId: user.id, afterCommit: resetPlayerPages });
  return "error" in result ? { error: result.error } : { message: `Statuss mainīts: ${result.ok.changed}.` };
}

export async function deletePlayer(id: number): Promise<FormState> {
  const user = await requireAdmin();
  const result = await deletePlayerRow(id, { userId: user.id, afterCommit: resetPlayerPages });
  return "error" in result ? result : {};
}

export async function addAlias(playerId: number, _prevState: FormState, formData: FormData): Promise<FormState> {
  const user = await requireAdmin();
  const result = await addPlayerAlias(playerId, formData, { userId: user.id, afterCommit: resetPlayerPages });
  return "error" in result ? result : {};
}

export async function deleteAlias(aliasId: number): Promise<FormState> {
  const user = await requireAdmin();
  const result = await deletePlayerAlias(aliasId, { userId: user.id, afterCommit: resetPlayerPages });
  return "error" in result ? result : {};
}

/**
 * After a player merge: everything resetPlayerPages resets, both profiles (the merged one now leads to the kept one),
 * and the admin screens whose rosters and protocols the merge moved.
 */
function resetMergedPlayerPages(keptId: number, mergedId: number) {
  resetPlayerPages();
  for (const path of mergedProfilePaths(keptId, mergedId)) revalidatePath(path);
  revalidatePath("/admin/cempionati", "layout");
  revalidatePath("/admin/speles", "layout");
}

/** A refused merge; a stale plan comes back refreshed. */
type MergeFormState = { error?: string; plan?: PlayerMergePlan } | undefined;

/** "Apvienot spēlētājus" → "Pārbaudīt": what merging `mergedId` into `keptId` does; nothing is written. */
export async function planPlayerMerge(keptId: number, mergedId: number): Promise<{ ok: PlayerMergePlan } | { error: string }> {
  await requireAdmin();
  return planPlayerMergeRows(keptId, mergedId, db);
}

export async function mergePlayers(
  keptId: number, _prevState: MergeFormState, formData: FormData,
): Promise<MergeFormState> {
  const user = await requireAdmin();
  const mergedId = Number(formData.get("mergedId"));
  const result = await mergePlayerRows(keptId, formData, { userId: user.id, afterCommit: () => resetMergedPlayerPages(keptId, mergedId) });
  if ("error" in result) return result;
  redirect(savedHref(`/admin/speletaji/${keptId}`));
}

/** Asked before the delete is confirmed; reads only. */
export async function checkPlayerDelete(id: number): Promise<string | null> {
  await requireAdmin();
  return currentDeleteBlocker("player", id);
}
