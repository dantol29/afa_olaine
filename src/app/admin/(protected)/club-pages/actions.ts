"use server";

import { revalidatePath, updateTag } from "next/cache";
import { redirect } from "next/navigation";

import { parsePreviewInput } from "@/lib/admin-input/club-pages";
import { savedHref } from "@/lib/admin-saved";
import { requireAdminSession } from "@/lib/auth";
import { PUBLIC_CONTENT_CACHE_TAG } from "@/lib/public-data-cache";
import { PAGES_AFTER_WRITE } from "@/lib/write/audit-write";

import { deleteClubPage as deleteClubPageRow, saveClubPage } from "./club-page-writes";

/** Runs after a committed write. Published pages are in the menu of every page, so the whole layout refreshes. */
function resetClubPages() {
  updateTag(PUBLIC_CONTENT_CACHE_TAG);
  for (const path of PAGES_AFTER_WRITE) revalidatePath(path);
  revalidatePath("/", "layout");
  revalidatePath("/klubs/[slug]", "page");
  revalidatePath("/admin/club-pages");
}

export async function createClubPage(_previous: { error?: string } | undefined, formData: FormData) {
  await requireAdminSession();
  const result = await saveClubPage(null, formData, resetClubPages);
  if ("error" in result) return result;
  redirect(savedHref("/admin/club-pages"));
}

export async function updateClubPage(id: number, _previous: { error?: string } | undefined, formData: FormData) {
  await requireAdminSession();
  const result = await saveClubPage(id, formData, resetClubPages);
  if ("error" in result) return result;
  redirect(savedHref("/admin/club-pages"));
}

export async function deleteClubPage(id: number): Promise<{ error?: string }> {
  await requireAdminSession();
  const result = await deleteClubPageRow(id, resetClubPages);
  return "error" in result ? result : {};
}

/** The text and buttons of «Priekšskatīt», cleaned on the server. Nothing is written. */
export async function prepareClubPagePreview(body: string, actionButtons: string) {
  await requireAdminSession();
  return parsePreviewInput(String(body), String(actionButtons));
}
