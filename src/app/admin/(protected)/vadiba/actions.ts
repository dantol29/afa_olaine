"use server";

import { revalidatePath, updateTag } from "next/cache";
import { redirect } from "next/navigation";

import type { BatchResult } from "@/lib/admin-batch-fields";
import { currentDeleteBlocker } from "@/lib/admin-delete-blockers";
import { savedHref } from "@/lib/admin-saved";
import { requireAdmin } from "@/lib/admin-session";
import { PUBLIC_CONTENT_CACHE_TAG } from "@/lib/public-data-cache";
import { PAGES_AFTER_WRITE } from "@/lib/write/audit-write";

import {
  addAlias as addAliasRow, deleteAlias as deleteAliasRow, deleteStaff as deleteStaffRow, savePositionChanges as savePositionRows,
  saveRoleChanges as saveRoleRows, saveStaff,
} from "./staff-writes";

/**
 * Runs after a committed write. People and roles show on /vadiba/<id>, on team pages (/komanda, /akademija,
 * /futzals), as article authors, in search and the sitemap, so the whole site is reset, then the admin screens.
 */
function resetStaffPages() {
  updateTag(PUBLIC_CONTENT_CACHE_TAG);
  for (const path of PAGES_AFTER_WRITE) revalidatePath(path);
  revalidatePath("/", "layout");
  revalidatePath("/admin/vadiba", "layout");
  revalidatePath("/admin/komandas", "layout");
}

type FormState = { error?: string } | undefined;

export async function createStaff(_prevState: FormState, formData: FormData) {
  const user = await requireAdmin();
  const result = await saveStaff(null, formData, { userId: user.id, afterCommit: resetStaffPages });
  if ("error" in result) return result;
  redirect(savedHref(`/admin/vadiba/${result.ok.id}`));
}

export async function updateStaff(id: number, _prevState: FormState, formData: FormData) {
  const user = await requireAdmin();
  const result = await saveStaff(id, formData, { userId: user.id, afterCommit: resetStaffPages });
  if ("error" in result) return result;
  redirect(savedHref("/admin/vadiba"));
}

export async function deleteStaff(id: number): Promise<FormState> {
  const user = await requireAdmin();
  const result = await deleteStaffRow(id, { userId: user.id, afterCommit: resetStaffPages });
  return "error" in result ? result : {};
}

/** "Saglabāt izmaiņas" of a person's Amati tab. */
export async function savePositionChanges(staffId: number, formData: FormData): Promise<BatchResult> {
  const user = await requireAdmin();
  const result = await savePositionRows(staffId, formData, { userId: user.id, afterCommit: resetStaffPages });
  return "error" in result ? result : {};
}

export async function addAlias(staffId: number, _prevState: FormState, formData: FormData): Promise<FormState> {
  const user = await requireAdmin();
  const result = await addAliasRow(staffId, formData, { userId: user.id, afterCommit: resetStaffPages });
  return "error" in result ? result : {};
}

export async function deleteAlias(aliasId: number): Promise<FormState> {
  const user = await requireAdmin();
  const result = await deleteAliasRow(aliasId, { userId: user.id, afterCommit: resetStaffPages });
  return "error" in result ? result : {};
}

/** "Saglabāt izmaiņas" of Vadība → Lomas. */
export async function saveRoleChanges(formData: FormData): Promise<BatchResult> {
  const user = await requireAdmin();
  const result = await saveRoleRows(formData, { userId: user.id, afterCommit: resetStaffPages });
  return "error" in result ? result : {};
}

/** Asked before the delete is confirmed; reads only. */
export async function checkStaffDelete(id: number): Promise<string | null> {
  await requireAdmin();
  return currentDeleteBlocker("staff", id);
}
