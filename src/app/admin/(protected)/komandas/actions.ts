"use server";

import { revalidatePath, updateTag } from "next/cache";
import { redirect } from "next/navigation";

import { requireAdminSession } from "@/lib/auth";
import { PUBLIC_CONTENT_CACHE_TAG } from "@/lib/public-data-cache";
import { PAGES_AFTER_WRITE } from "@/lib/write/audit-write";

import { deleteTeam as deleteTeamRow, saveTeam } from "./team-writes";

/**
 * Runs after a committed write. A team shows on /komanda, /akademija, /futzals, in game cards, filters, profiles,
 * search and the sitemap, so the whole site is reset.
 */
function resetTeamPages() {
  updateTag(PUBLIC_CONTENT_CACHE_TAG);
  for (const path of PAGES_AFTER_WRITE) revalidatePath(path);
  revalidatePath("/", "layout");
  revalidatePath("/admin/komandas");
}

type FormState = { error?: string } | undefined;

export async function createTeam(_prevState: FormState, formData: FormData) {
  await requireAdminSession();
  const result = await saveTeam(null, formData, resetTeamPages);
  if ("error" in result) return result;
  redirect(`/admin/komandas/${result.ok.id}`);
}

export async function updateTeam(id: number, _prevState: FormState, formData: FormData) {
  await requireAdminSession();
  const result = await saveTeam(id, formData, resetTeamPages);
  if ("error" in result) return result;
  redirect("/admin/komandas");
}

export async function deleteTeam(id: number): Promise<FormState> {
  await requireAdminSession();
  const result = await deleteTeamRow(id, resetTeamPages);
  return "error" in result ? result : {};
}
