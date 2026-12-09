"use server";

import { revalidatePath, updateTag } from "next/cache";
import { redirect } from "next/navigation";

import { requireAdminSession } from "@/lib/auth";
import { PUBLIC_CONTENT_CACHE_TAG } from "@/lib/public-data-cache";
import { PAGES_AFTER_WRITE } from "@/lib/write/audit-write";

import { addPlayerAlias, deletePlayer as deletePlayerRow, deletePlayerAlias, savePlayer } from "./player-writes";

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
  await requireAdminSession();
  const result = await savePlayer(null, formData, resetPlayerPages);
  if ("error" in result) return result;
  redirect(`/admin/speletaji/${result.ok.id}`);
}

export async function updatePlayer(id: number, _prevState: FormState, formData: FormData) {
  await requireAdminSession();
  const result = await savePlayer(id, formData, resetPlayerPages);
  if ("error" in result) return result;
  redirect("/admin/speletaji");
}

export async function deletePlayer(id: number): Promise<FormState> {
  await requireAdminSession();
  const result = await deletePlayerRow(id, resetPlayerPages);
  return "error" in result ? result : {};
}

export async function addAlias(playerId: number, _prevState: FormState, formData: FormData): Promise<FormState> {
  await requireAdminSession();
  const result = await addPlayerAlias(playerId, formData, resetPlayerPages);
  return "error" in result ? result : {};
}

export async function deleteAlias(aliasId: number): Promise<FormState> {
  await requireAdminSession();
  const result = await deletePlayerAlias(aliasId, resetPlayerPages);
  return "error" in result ? result : {};
}
