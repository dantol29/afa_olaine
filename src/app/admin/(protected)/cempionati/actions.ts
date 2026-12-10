"use server";

import { revalidatePath, updateTag } from "next/cache";
import { redirect } from "next/navigation";

import type { BatchResult } from "@/lib/admin-batch-fields";
import { currentDeleteBlocker } from "@/lib/admin-delete-blockers";
import { deletedHref, savedHref } from "@/lib/admin-saved";
import { entrySavedMessage } from "@/lib/admin-entry-texts";
import type { PreviewSaveResult, RosterPlan } from "@/lib/preview/roster-plan";
import { requireAdminSession } from "@/lib/auth";
import { PUBLIC_CONTENT_CACHE_TAG } from "@/lib/public-data-cache";
import { PAGES_AFTER_WRITE } from "@/lib/write/audit-write";

import { deleteChampionship as deleteChampionshipRow, saveChampionship } from "./championship-writes";
import {
  previewEntryRoster as buildEntryRosterPlan, saveEntryRoster as saveEntryRosterRows, saveEntryRosterChanges as saveEntryRosterChangeRows,
} from "./entry-roster-writes";
import {
  addEntryAlias as addEntryAliasRow, createEntry as createEntryRow, deleteEntry as deleteEntryRow, deleteEntryAlias as deleteEntryAliasRow,
  moveEntry as moveEntryRow, saveEntry,
} from "./entry-writes";
import { createSource as createSourceRow, deleteSource as deleteSourceRow, saveSource } from "./source-writes";

/**
 * Runs after a committed write. Championships and entries name the games on every page (lists, cards, team pages,
 * calendars, the homepage table and its championship), so the whole site is
 * reset, then the admin screens that show them.
 */
function resetChampionshipPages() {
  updateTag(PUBLIC_CONTENT_CACHE_TAG);
  for (const path of PAGES_AFTER_WRITE) revalidatePath(path);
  revalidatePath("/", "layout");
  revalidatePath("/admin/cempionati", "layout");
  revalidatePath("/admin/speletaji", "layout");
}

type FormState = { error?: string; message?: string } | undefined;

export async function createChampionship(_prevState: FormState, formData: FormData) {
  await requireAdminSession();
  const result = await saveChampionship(null, formData, resetChampionshipPages);
  if ("error" in result) return result;
  // A new championship has no entries yet: they are the next thing to add.
  redirect(savedHref(`/admin/cempionati/${result.ok.id}?tab=pieteikumi`));
}

export async function updateChampionship(id: number, _prevState: FormState, formData: FormData) {
  await requireAdminSession();
  const result = await saveChampionship(id, formData, resetChampionshipPages);
  if ("error" in result) return result;
  redirect(savedHref("/admin/cempionati"));
}

export async function deleteChampionship(id: number): Promise<FormState> {
  await requireAdminSession();
  const result = await deleteChampionshipRow(id, resetChampionshipPages);
  return "error" in result ? result : {};
}

export async function createEntry(championshipId: number, _prevState: FormState, formData: FormData) {
  await requireAdminSession();
  const result = await createEntryRow(championshipId, formData, resetChampionshipPages);
  if ("error" in result) return result;
  redirect(savedHref(`/admin/cempionati/pieteikums/${result.ok.id}`));
}

export async function updateEntry(id: number, _prevState: FormState, formData: FormData): Promise<FormState> {
  await requireAdminSession();
  const result = await saveEntry(id, formData, resetChampionshipPages);
  return "error" in result ? result : { message: entrySavedMessage(formData.getAll("teamIds").length) };
}

export async function moveEntry(id: number, _prevState: FormState, formData: FormData): Promise<FormState> {
  await requireAdminSession();
  const result = await moveEntryRow(id, formData, resetChampionshipPages);
  return "error" in result ? result : { message: "Pieteikums pārcelts." };
}

/** Deletes from the entry's own card, so a success leaves for the championship's list of entries. */
export async function deleteEntry(id: number): Promise<FormState> {
  await requireAdminSession();
  const result = await deleteEntryRow(id, resetChampionshipPages);
  if ("error" in result) return result;
  redirect(deletedHref(result.ok ? `/admin/cempionati/${result.ok.championshipId}?tab=pieteikumi` : "/admin/cempionati"));
}

export async function addEntryAlias(entryId: number, _prevState: FormState, formData: FormData): Promise<FormState> {
  await requireAdminSession();
  const result = await addEntryAliasRow(entryId, formData, resetChampionshipPages);
  return "error" in result ? result : {};
}

export async function deleteEntryAlias(aliasId: number): Promise<FormState> {
  await requireAdminSession();
  const result = await deleteEntryAliasRow(aliasId, resetChampionshipPages);
  return "error" in result ? result : {};
}

export async function createSource(entryId: number, _prevState: FormState, formData: FormData): Promise<FormState> {
  await requireAdminSession();
  const result = await createSourceRow(entryId, formData, resetChampionshipPages);
  return "error" in result ? result : { message: "Avots pievienots." };
}

export async function updateSource(sourceId: number, _prevState: FormState, formData: FormData): Promise<FormState> {
  await requireAdminSession();
  const result = await saveSource(sourceId, formData, resetChampionshipPages);
  if ("error" in result) return result;
  const { closed } = result.ok;
  return { message: closed > 0 ? `Saglabāts. Aizvērti jautājumi un ieteikumi: ${closed}.` : "Saglabāts." };
}

export async function deleteSource(sourceId: number): Promise<FormState> {
  await requireAdminSession();
  const result = await deleteSourceRow(sourceId, resetChampionshipPages);
  return "error" in result ? result : {};
}

/** "Ielīmēt tekstu" / "Pievienot manuāli" → "Pārbaudīt": the plan; nothing is written. */
export async function previewEntryRoster(entryId: number, input: unknown): Promise<{ ok: RosterPlan } | { error: string }> {
  await requireAdminSession();
  return buildEntryRosterPlan(entryId, input);
}

/** "Saglabāt": the same input with the admin's answers and the row versions shown. */
export async function saveEntryRoster(entryId: number, submission: unknown): Promise<PreviewSaveResult> {
  await requireAdminSession();
  return saveEntryRosterRows(entryId, submission, resetChampionshipPages);
}

/** "Saglabāt izmaiņas" of the roster tab. */
export async function saveEntryRosterChanges(entryId: number, formData: FormData): Promise<BatchResult> {
  await requireAdminSession();
  const result = await saveEntryRosterChangeRows(entryId, formData, resetChampionshipPages);
  return "error" in result ? result : {};
}

/** Asked before the delete is confirmed; reads only. */
export async function checkChampionshipDelete(id: number): Promise<string | null> {
  await requireAdminSession();
  return currentDeleteBlocker("championship", id);
}
