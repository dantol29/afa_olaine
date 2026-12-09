"use server";

import { revalidatePath, updateTag } from "next/cache";
import { redirect } from "next/navigation";

import { requireAdminSession } from "@/lib/auth";
import { PUBLIC_CONTENT_CACHE_TAG } from "@/lib/public-data-cache";
import { PAGES_AFTER_WRITE } from "@/lib/write/audit-write";

import {
  addAlias as addAliasRow, addPosition as addPositionRow, deleteAlias as deleteAliasRow, deletePosition as deletePositionRow,
  deleteRole as deleteRoleRow, deleteStaff as deleteStaffRow, moveRole as moveRoleRow, saveRole, saveStaff,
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
  await requireAdminSession();
  const result = await saveStaff(null, formData, resetStaffPages);
  if ("error" in result) return result;
  redirect(`/admin/vadiba/${result.ok.id}`);
}

export async function updateStaff(id: number, _prevState: FormState, formData: FormData) {
  await requireAdminSession();
  const result = await saveStaff(id, formData, resetStaffPages);
  if ("error" in result) return result;
  redirect("/admin/vadiba");
}

export async function deleteStaff(id: number): Promise<FormState> {
  await requireAdminSession();
  const result = await deleteStaffRow(id, resetStaffPages);
  return "error" in result ? result : {};
}

export async function addPosition(staffId: number, _prevState: FormState, formData: FormData): Promise<FormState> {
  await requireAdminSession();
  const result = await addPositionRow(staffId, formData, resetStaffPages);
  return "error" in result ? result : {};
}

export async function deletePosition(positionId: number): Promise<FormState> {
  await requireAdminSession();
  const result = await deletePositionRow(positionId, resetStaffPages);
  return "error" in result ? result : {};
}

export async function addAlias(staffId: number, _prevState: FormState, formData: FormData): Promise<FormState> {
  await requireAdminSession();
  const result = await addAliasRow(staffId, formData, resetStaffPages);
  return "error" in result ? result : {};
}

export async function deleteAlias(aliasId: number): Promise<FormState> {
  await requireAdminSession();
  const result = await deleteAliasRow(aliasId, resetStaffPages);
  return "error" in result ? result : {};
}

export async function createRole(_prevState: FormState, formData: FormData): Promise<FormState> {
  await requireAdminSession();
  const result = await saveRole(null, formData, resetStaffPages);
  return "error" in result ? result : {};
}

export async function updateRole(id: number, _prevState: FormState, formData: FormData): Promise<FormState> {
  await requireAdminSession();
  const result = await saveRole(id, formData, resetStaffPages);
  return "error" in result ? result : {};
}

export async function deleteRole(id: number): Promise<FormState> {
  await requireAdminSession();
  const result = await deleteRoleRow(id, resetStaffPages);
  return "error" in result ? result : {};
}

export async function moveRole(id: number, direction: "up" | "down") {
  await requireAdminSession();
  await moveRoleRow(id, direction, resetStaffPages);
}
