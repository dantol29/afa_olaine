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
  copyRoster as copyRosterRows, type Placement, placeTickedRows, saveRosterChanges as saveRosterChangeRows,
} from "./roster-writes";
import {
  previewRosterImport as buildRosterImportPlan, type RosterImportResult, saveRosterImport as saveRosterImportRows,
} from "./roster-import-writes";
import { deleteTeam as deleteTeamRow, saveTeam, saveTeamOrder } from "./team-writes";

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

/**
 * Runs after a committed roster write. Rosters show on the team pages, in profiles (photo), search and the sitemap,
 * so the whole site is reset, then the admin screens that show rosters (team card, player list and card).
 */
function resetRosterPages() {
  updateTag(PUBLIC_CONTENT_CACHE_TAG);
  for (const path of PAGES_AFTER_WRITE) revalidatePath(path);
  revalidatePath("/", "layout");
  revalidatePath("/admin/komandas", "layout");
  revalidatePath("/admin/speletaji", "layout");
}

type FormState = { error?: string; message?: string } | undefined;

export async function createTeam(_prevState: FormState, formData: FormData) {
  const user = await requireAdmin();
  const result = await saveTeam(null, formData, { userId: user.id, afterCommit: resetTeamPages });
  if ("error" in result) return result;
  redirect(savedHref(`/admin/komandas/${result.ok.id}`));
}

export async function updateTeam(id: number, _prevState: FormState, formData: FormData) {
  const user = await requireAdmin();
  const result = await saveTeam(id, formData, { userId: user.id, afterCommit: resetTeamPages });
  if ("error" in result) return result;
  redirect(savedHref("/admin/komandas"));
}

/** "Saglabāt izmaiņas" of the arrows. */
export async function saveTeamPlaces(formData: FormData): Promise<BatchResult> {
  const user = await requireAdmin();
  const result = await saveTeamOrder(formData, { userId: user.id, afterCommit: resetTeamPages });
  return "error" in result ? result : {};
}

export async function deleteTeam(id: number): Promise<FormState> {
  const user = await requireAdmin();
  const result = await deleteTeamRow(id, { userId: user.id, afterCommit: resetTeamPages });
  return "error" in result ? result : {};
}

/** "Saglabāt izmaiņas" of a team's roster. */
export async function saveRosterChanges(teamId: number, seasonId: number, formData: FormData): Promise<BatchResult> {
  const user = await requireAdmin();
  const result = await saveRosterChangeRows(teamId, seasonId, formData, { userId: user.id, afterCommit: resetRosterPages });
  return "error" in result ? result : {};
}

/** "Pievienoti: 2, atgriezušies: 1, jau bija: 1." */
function placementSummary(counts: Record<Placement, number>): string {
  return `Pievienoti: ${counts.added}, atgriezušies: ${counts.returned}, jau bija: ${counts.already}.`;
}

/** "Pārcelt" or "Pievienot" of the ticked players. */
export async function placeTickedPlayers(teamId: number, seasonId: number, _prevState: FormState, formData: FormData): Promise<FormState> {
  const user = await requireAdmin();
  const result = await placeTickedRows(teamId, seasonId, formData, { userId: user.id, afterCommit: resetRosterPages });
  return "error" in result ? result : { message: placementSummary(result.ok) };
}

export async function copyRoster(teamId: number, seasonId: number, _prevState: FormState, formData: FormData): Promise<FormState> {
  const user = await requireAdmin();
  const result = await copyRosterRows(teamId, seasonId, formData, { userId: user.id, afterCommit: resetRosterPages });
  return "error" in result ? result : { message: placementSummary(result.ok) };
}

/** "Importēt sarakstu" → "Pārbaudīt": the plan of the pasted text; nothing is written. */
export async function previewRosterImport(teamId: number, seasonId: number, text: string, surnameFirst: boolean) {
  await requireAdmin();
  return buildRosterImportPlan(teamId, seasonId, text, surnameFirst);
}

/** "Importēt sarakstu" → "Saglabāt": the pasted text and its name order with the admin's answers and the row versions shown. */
export async function saveRosterImport(teamId: number, seasonId: number, submission: unknown): Promise<RosterImportResult> {
  const user = await requireAdmin();
  return saveRosterImportRows(teamId, seasonId, submission, { userId: user.id, afterCommit: resetRosterPages });
}

/** Asked before the delete is confirmed; reads only. */
export async function checkTeamDelete(id: number): Promise<string | null> {
  await requireAdmin();
  return currentDeleteBlocker("team", id);
}
