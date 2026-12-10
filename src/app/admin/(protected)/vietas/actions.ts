"use server";

import { revalidatePath, updateTag } from "next/cache";
import { redirect } from "next/navigation";

import { db } from "@/db/client";
import { currentDeleteBlocker } from "@/lib/admin-delete-blockers";
import type { MergePlan } from "@/lib/admin-directory-write";
import { savedHref } from "@/lib/admin-saved";
import { requireAdminSession } from "@/lib/auth";
import { PUBLIC_CONTENT_CACHE_TAG } from "@/lib/public-data-cache";
import { PAGES_AFTER_WRITE } from "@/lib/write/audit-write";

import {
  addVenueAlias as addVenueAliasRow, deleteVenue as deleteVenueRow, deleteVenueAlias as deleteVenueAliasRow, mergeVenue as mergeVenueRows,
  planVenueMerge as planVenueMergeRows, saveVenue,
} from "./venue-writes";

/**
 * Runs after a committed write. A venue shows with every game and event (lists, cards, calendars, the homepage), so
 * the whole site is reset, then the admin screens that pick venues.
 */
function resetVenuePages() {
  updateTag(PUBLIC_CONTENT_CACHE_TAG);
  for (const path of PAGES_AFTER_WRITE) revalidatePath(path);
  revalidatePath("/", "layout");
  revalidatePath("/admin/vietas", "layout");
  revalidatePath("/admin/events", "layout");
}

type FormState = { error?: string } | undefined;

export async function createVenue(_prevState: FormState, formData: FormData) {
  await requireAdminSession();
  const result = await saveVenue(null, formData, resetVenuePages);
  if ("error" in result) return result;
  redirect(savedHref(`/admin/vietas/${result.ok.id}`));
}

export async function updateVenue(id: number, _prevState: FormState, formData: FormData) {
  await requireAdminSession();
  const result = await saveVenue(id, formData, resetVenuePages);
  if ("error" in result) return result;
  redirect(savedHref("/admin/vietas"));
}

export async function deleteVenue(id: number): Promise<FormState> {
  await requireAdminSession();
  const result = await deleteVenueRow(id, resetVenuePages);
  return "error" in result ? result : {};
}

export async function addVenueAlias(venueId: number, _prevState: FormState, formData: FormData): Promise<FormState> {
  await requireAdminSession();
  const result = await addVenueAliasRow(venueId, formData, resetVenuePages);
  return "error" in result ? result : {};
}

export async function deleteVenueAlias(aliasId: number): Promise<FormState> {
  await requireAdminSession();
  const result = await deleteVenueAliasRow(aliasId, resetVenuePages);
  return "error" in result ? result : {};
}

/** "Apvienot ar…" → "Pārbaudīt": what the merge moves; nothing is written. */
export async function planVenueMerge(venueId: number, targetId: number): Promise<{ ok: MergePlan } | { error: string }> {
  await requireAdminSession();
  return planVenueMergeRows(venueId, targetId, db);
}

export async function mergeVenue(venueId: number, _prevState: FormState, formData: FormData): Promise<FormState> {
  await requireAdminSession();
  const result = await mergeVenueRows(venueId, formData, resetVenuePages);
  if ("error" in result) return result;
  redirect(savedHref(`/admin/vietas/${result.ok.targetId}`));
}

/** Asked before the delete is confirmed; reads only. */
export async function checkVenueDelete(id: number): Promise<string | null> {
  await requireAdminSession();
  return currentDeleteBlocker("venue", id);
}
