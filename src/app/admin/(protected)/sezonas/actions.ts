"use server";

import { revalidatePath, updateTag } from "next/cache";
import { redirect } from "next/navigation";

import type { BatchResult } from "@/lib/admin-batch-fields";
import { currentDeleteBlocker } from "@/lib/admin-delete-blockers";
import { savedHref } from "@/lib/admin-saved";
import { requireAdmin } from "@/lib/admin-session";
import { PUBLIC_CONTENT_CACHE_TAG } from "@/lib/public-data-cache";
import { PAGES_AFTER_WRITE } from "@/lib/write/audit-write";

import { makeSeasonCurrent, previewNewSeason as buildNewSeasonPlan, saveNewSeason as saveNewSeasonRows } from "./season-wizard-writes";
import { deleteSeason as deleteSeasonRow, deleteSport as deleteSportRow, saveSeason, saveSeasonOrder, saveSport } from "./sport-writes";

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

/** After the wizard or "Rādīt mājaslapā": the sport pages as for any sport change, and the admin screens that show rosters. */
function resetSeasonWizardPages() {
  resetSportPages();
  revalidatePath("/admin/sezonas", "layout");
  revalidatePath("/admin/komandas", "layout");
  revalidatePath("/admin/speletaji", "layout");
}

type FormState = { error?: string } | undefined;

export async function createSport(_prevState: FormState, formData: FormData) {
  const user = await requireAdmin();
  const result = await saveSport(null, formData, { userId: user.id, afterCommit: resetSportPages });
  if ("error" in result) return result;
  redirect(savedHref("/admin/sezonas"));
}

export async function updateSport(id: number, _prevState: FormState, formData: FormData) {
  const user = await requireAdmin();
  const result = await saveSport(id, formData, { userId: user.id, afterCommit: resetSportPages });
  if ("error" in result) return result;
  redirect(savedHref("/admin/sezonas"));
}

export async function deleteSport(id: number): Promise<FormState> {
  const user = await requireAdmin();
  const result = await deleteSportRow(id, { userId: user.id, afterCommit: resetSportPages });
  return "error" in result ? result : {};
}

export async function createSeason(sportId: number, _prevState: FormState, formData: FormData) {
  const user = await requireAdmin();
  const result = await saveSeason(null, sportId, formData, { userId: user.id, afterCommit: resetSportPages });
  if ("error" in result) return result;
  redirect(savedHref("/admin/sezonas"));
}

export async function updateSeason(id: number, _prevState: FormState, formData: FormData) {
  const user = await requireAdmin();
  const result = await saveSeason(id, null, formData, { userId: user.id, afterCommit: resetSportPages });
  if ("error" in result) return result;
  redirect(savedHref("/admin/sezonas"));
}

/** "Saglabāt izmaiņas" of the arrows. */
export async function saveSeasonPlaces(formData: FormData): Promise<BatchResult> {
  const user = await requireAdmin();
  const result = await saveSeasonOrder(formData, { userId: user.id, afterCommit: resetSportPages });
  return "error" in result ? result : {};
}

export async function deleteSeason(id: number): Promise<FormState> {
  const user = await requireAdmin();
  const result = await deleteSeasonRow(id, { userId: user.id, afterCommit: resetSportPages });
  return "error" in result ? result : {};
}

/** "Jauna sezona" → "Pārbaudīt": the plan; nothing is written. */
export async function previewNewSeason(input: unknown) {
  await requireAdmin();
  return buildNewSeasonPlan(input);
}

/** "Jauna sezona" → "Izveidot sastāvus": the input with the version of the plan the admin saw. */
export async function saveNewSeason(submission: unknown) {
  const user = await requireAdmin();
  return saveNewSeasonRows(submission, { userId: user.id, afterCommit: resetSeasonWizardPages });
}

/** "Rādīt mājaslapā": the site switches to the season's rosters. */
export async function makeSeasonCurrentAction(sportId: number, seasonId: number): Promise<FormState & { emptyTeams?: string[] }> {
  const user = await requireAdmin();
  const result = await makeSeasonCurrent(sportId, seasonId, { userId: user.id, afterCommit: resetSeasonWizardPages });
  return "error" in result ? result : { emptyTeams: result.ok.emptyTeams };
}

/** Asked before the delete is confirmed; reads only. */
export async function checkSportDelete(id: number): Promise<string | null> {
  await requireAdmin();
  return currentDeleteBlocker("sport", id);
}

/** Asked before the delete is confirmed; reads only. */
export async function checkSeasonDelete(id: number): Promise<string | null> {
  await requireAdmin();
  return currentDeleteBlocker("season", id);
}
