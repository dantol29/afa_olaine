"use server";

import { revalidatePath, updateTag } from "next/cache";
import { redirect } from "next/navigation";

import { requireAdminSession } from "@/lib/auth";
import { PUBLIC_CONTENT_CACHE_TAG } from "@/lib/public-data-cache";
import { PAGES_AFTER_WRITE } from "@/lib/write/audit-write";

import {
  addNewRosterPlayer as addNewRosterPlayerRow, addRosterPlayer as addRosterPlayerRow, copyRoster as copyRosterRows,
  moveRosterRows as moveRosterRowsTo, type Placement, removeRosterRow as removeRosterRowById, saveRosterRow as saveRosterRowFields,
  takeFromProfile,
} from "./roster-writes";
import {
  previewRosterImport as buildRosterImportPlan, type RosterImportResult, saveRosterImport as saveRosterImportRows,
} from "./roster-import-writes";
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

export async function addRosterPlayer(teamId: number, seasonId: number, _prevState: FormState, formData: FormData): Promise<FormState> {
  await requireAdminSession();
  const playerId = Number(formData.get("playerId"));
  if (!Number.isSafeInteger(playerId) || playerId <= 0) return { error: "Jāizvēlas spēlētājs." };
  const result = await addRosterPlayerRow(teamId, seasonId, playerId, resetRosterPages);
  if ("error" in result) return result;
  return { message: result.ok.placement === "returned" ? "Spēlētājs atgriezies sastāvā." : "Spēlētājs pievienots." };
}

export async function addNewRosterPlayer(teamId: number, seasonId: number, _prevState: FormState, formData: FormData): Promise<FormState> {
  await requireAdminSession();
  const result = await addNewRosterPlayerRow(teamId, seasonId, formData, resetRosterPages);
  return "error" in result ? result : { message: "Jauns spēlētājs izveidots un pievienots." };
}

export async function saveRosterRow(rowId: number, _prevState: FormState, formData: FormData): Promise<FormState> {
  await requireAdminSession();
  const result = await saveRosterRowFields(rowId, formData, resetRosterPages);
  return "error" in result ? result : { message: "Saglabāts." };
}

export async function takeRosterRowFromProfile(rowId: number): Promise<void> {
  await requireAdminSession();
  await takeFromProfile(rowId, resetRosterPages);
}

export async function removeRosterRow(rowId: number): Promise<FormState> {
  await requireAdminSession();
  const result = await removeRosterRowById(rowId, resetRosterPages);
  return "error" in result ? result : {};
}

/** "Pievienoti: 2, atgriezušies: 1, jau bija: 1." */
function placementSummary(counts: Record<Placement, number>): string {
  return `Pievienoti: ${counts.added}, atgriezušies: ${counts.returned}, jau bija: ${counts.already}.`;
}

export async function moveRosterRows(teamId: number, seasonId: number, _prevState: FormState, formData: FormData): Promise<FormState> {
  await requireAdminSession();
  const result = await moveRosterRowsTo(teamId, seasonId, formData, resetRosterPages);
  return "error" in result ? result : { message: placementSummary(result.ok) };
}

export async function copyRoster(teamId: number, seasonId: number, _prevState: FormState, formData: FormData): Promise<FormState> {
  await requireAdminSession();
  const result = await copyRosterRows(teamId, seasonId, formData, resetRosterPages);
  return "error" in result ? result : { message: placementSummary(result.ok) };
}

/** "Importēt sarakstu" → "Pārbaudīt": the plan of the pasted text; nothing is written. */
export async function previewRosterImport(teamId: number, seasonId: number, text: string) {
  await requireAdminSession();
  return buildRosterImportPlan(teamId, seasonId, text);
}

/** "Importēt sarakstu" → "Saglabāt": the pasted text with the admin's answers and the row versions shown. */
export async function saveRosterImport(teamId: number, seasonId: number, submission: unknown): Promise<RosterImportResult> {
  await requireAdminSession();
  return saveRosterImportRows(teamId, seasonId, submission, resetRosterPages);
}
