"use server";

import { revalidatePath, updateTag } from "next/cache";
import { redirect } from "next/navigation";

import { requireAdminSession } from "@/lib/auth";
import { PUBLIC_CONTENT_CACHE_TAG } from "@/lib/public-data-cache";
import { PAGES_AFTER_WRITE } from "@/lib/write/audit-write";

import { deleteSeason as deleteSeasonRow, deleteSport as deleteSportRow, saveSeason, saveSport } from "./sport-writes";

/**
 * Runs after a committed write. The main team decides /komanda, the current season every roster and the homepage
 * blocks, the description the /futzals text: the whole site is reset.
 */
function resetSportPages() {
  updateTag(PUBLIC_CONTENT_CACHE_TAG);
  for (const path of PAGES_AFTER_WRITE) revalidatePath(path);
  revalidatePath("/", "layout");
  revalidatePath("/admin/sezonas");
}

type FormState = { error?: string } | undefined;

export async function createSport(_prevState: FormState, formData: FormData) {
  await requireAdminSession();
  const result = await saveSport(null, formData, resetSportPages);
  if ("error" in result) return result;
  redirect("/admin/sezonas");
}

export async function updateSport(id: number, _prevState: FormState, formData: FormData) {
  await requireAdminSession();
  const result = await saveSport(id, formData, resetSportPages);
  if ("error" in result) return result;
  redirect("/admin/sezonas");
}

export async function deleteSport(id: number): Promise<FormState> {
  await requireAdminSession();
  const result = await deleteSportRow(id, resetSportPages);
  return "error" in result ? result : {};
}

export async function createSeason(sportId: number, _prevState: FormState, formData: FormData) {
  await requireAdminSession();
  const result = await saveSeason(null, sportId, formData, resetSportPages);
  if ("error" in result) return result;
  redirect("/admin/sezonas");
}

export async function updateSeason(id: number, _prevState: FormState, formData: FormData) {
  await requireAdminSession();
  const result = await saveSeason(id, null, formData, resetSportPages);
  if ("error" in result) return result;
  redirect("/admin/sezonas");
}

export async function deleteSeason(id: number): Promise<FormState> {
  await requireAdminSession();
  const result = await deleteSeasonRow(id, resetSportPages);
  return "error" in result ? result : {};
}
