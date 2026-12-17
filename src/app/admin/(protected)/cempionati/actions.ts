"use server";

import { revalidatePath, updateTag } from "next/cache";
import { redirect } from "next/navigation";

import type { BatchResult } from "@/lib/admin-batch-fields";
import { currentDeleteBlocker } from "@/lib/admin-delete-blockers";
import { deletedHref, savedHref } from "@/lib/admin-saved";
import { entrySavedMessage } from "@/lib/admin-entry-texts";
import { requireAdmin } from "@/lib/admin-session";
import type { PreviewSaveResult, RosterPlan } from "@/lib/preview/roster-plan";
import { PUBLIC_CONTENT_CACHE_TAG } from "@/lib/public-data-cache";
import { PAGES_AFTER_WRITE } from "@/lib/write/audit-write";

import {
  deleteChampionship as deleteChampionshipRow, makeMainChampionship as makeMainChampionshipRow, saveChampionship,
} from "./championship-writes";
import {
  addEntryPlayersToTeam as addEntryPlayersToTeamRows, previewEntryRoster as buildEntryRosterPlan, saveEntryRoster as saveEntryRosterRows, saveEntryRosterChanges as saveEntryRosterChangeRows,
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
  const user = await requireAdmin();
  const result = await saveChampionship(null, formData, { userId: user.id, afterCommit: resetChampionshipPages });
  if ("error" in result) return result;
  // A new championship has no entries yet: they are the next thing to add.
  redirect(savedHref(`/admin/cempionati/${result.ok.id}?tab=pieteikumi`));
}

export async function updateChampionship(id: number, _prevState: FormState, formData: FormData) {
  const user = await requireAdmin();
  const result = await saveChampionship(id, formData, { userId: user.id, afterCommit: resetChampionshipPages });
  if ("error" in result) return result;
  redirect(savedHref("/admin/cempionati"));
}

/** «Padarīt par galveno». */
export async function makeMainChampionship(id: number, shownMainId: number | null): Promise<FormState> {
  const user = await requireAdmin();
  const result = await makeMainChampionshipRow(id, shownMainId, { userId: user.id, afterCommit: resetChampionshipPages });
  return "error" in result ? result : {};
}

export async function deleteChampionship(id: number): Promise<FormState> {
  const user = await requireAdmin();
  const result = await deleteChampionshipRow(id, { userId: user.id, afterCommit: resetChampionshipPages });
  return "error" in result ? result : {};
}

export async function createEntry(championshipId: number, _prevState: FormState, formData: FormData) {
  const user = await requireAdmin();
  const result = await createEntryRow(championshipId, formData, { userId: user.id, afterCommit: resetChampionshipPages });
  if ("error" in result) return result;
  redirect(savedHref(`/admin/cempionati/pieteikums/${result.ok.id}`));
}

export async function updateEntry(id: number, _prevState: FormState, formData: FormData): Promise<FormState> {
  const user = await requireAdmin();
  const result = await saveEntry(id, formData, { userId: user.id, afterCommit: resetChampionshipPages });
  return "error" in result ? result : { message: entrySavedMessage(formData.getAll("teamIds").length) };
}

export async function moveEntry(id: number, _prevState: FormState, formData: FormData): Promise<FormState> {
  const user = await requireAdmin();
  const result = await moveEntryRow(id, formData, { userId: user.id, afterCommit: resetChampionshipPages });
  return "error" in result ? result : { message: "Pieteikums pārcelts." };
}

/** Deletes from the entry's own card, so a success leaves for the championship's list of entries. */
export async function deleteEntry(id: number): Promise<FormState> {
  const user = await requireAdmin();
  const result = await deleteEntryRow(id, { userId: user.id, afterCommit: resetChampionshipPages });
  if ("error" in result) return result;
  redirect(deletedHref(result.ok ? `/admin/cempionati/${result.ok.championshipId}?tab=pieteikumi` : "/admin/cempionati"));
}

export async function addEntryAlias(entryId: number, _prevState: FormState, formData: FormData): Promise<FormState> {
  const user = await requireAdmin();
  const result = await addEntryAliasRow(entryId, formData, { userId: user.id, afterCommit: resetChampionshipPages });
  return "error" in result ? result : {};
}

export async function deleteEntryAlias(aliasId: number): Promise<FormState> {
  const user = await requireAdmin();
  const result = await deleteEntryAliasRow(aliasId, { userId: user.id, afterCommit: resetChampionshipPages });
  return "error" in result ? result : {};
}

export async function createSource(entryId: number, _prevState: FormState, formData: FormData): Promise<FormState> {
  const user = await requireAdmin();
  const result = await createSourceRow(entryId, formData, { userId: user.id, afterCommit: resetChampionshipPages });
  return "error" in result ? result : { message: "Avots pievienots." };
}

export async function updateSource(sourceId: number, _prevState: FormState, formData: FormData): Promise<FormState> {
  const user = await requireAdmin();
  const result = await saveSource(sourceId, formData, { userId: user.id, afterCommit: resetChampionshipPages });
  if ("error" in result) return result;
  const { closed } = result.ok;
  return { message: closed > 0 ? `Saglabāts. Aizvērti jautājumi un ieteikumi: ${closed}.` : "Saglabāts." };
}

export async function deleteSource(sourceId: number): Promise<FormState> {
  const user = await requireAdmin();
  const result = await deleteSourceRow(sourceId, { userId: user.id, afterCommit: resetChampionshipPages });
  return "error" in result ? result : {};
}

/** "Ielīmēt tekstu" / "Pievienot manuāli" → "Pārbaudīt": the plan; nothing is written. */
export async function previewEntryRoster(entryId: number, input: unknown): Promise<{ ok: RosterPlan } | { error: string }> {
  await requireAdmin();
  return buildEntryRosterPlan(entryId, input);
}

/** "Saglabāt": the same input with the admin's answers and the row versions shown. */
export async function saveEntryRoster(entryId: number, submission: unknown): Promise<PreviewSaveResult> {
  const user = await requireAdmin();
  return saveEntryRosterRows(entryId, submission, { userId: user.id, afterCommit: resetChampionshipPages });
}

/** "Pievienot komandas sastāvam" on Pieteikums: the ticked players into a linked team's roster for the season. */
export async function addEntryPlayersToTeam(entryId: number, _prevState: FormState, formData: FormData): Promise<FormState> {
  const user = await requireAdmin();
  const result = await addEntryPlayersToTeamRows(entryId, formData, {
    userId: user.id,
    afterCommit: () => { resetChampionshipPages(); revalidatePath("/admin/komandas", "layout"); },
  });
  if ("error" in result) return result;
  const { added, returned, already } = result.ok;
  return { message: `Pievienoti: ${added}, atgriezušies: ${returned}, jau bija: ${already}.` };
}

/** "Saglabāt izmaiņas" of the roster tab. */
export async function saveEntryRosterChanges(entryId: number, formData: FormData): Promise<BatchResult> {
  const user = await requireAdmin();
  const result = await saveEntryRosterChangeRows(entryId, formData, { userId: user.id, afterCommit: resetChampionshipPages });
  return "error" in result ? result : {};
}

/** Asked before the delete is confirmed; reads only. */
export async function checkChampionshipDelete(id: number): Promise<string | null> {
  await requireAdmin();
  return currentDeleteBlocker("championship", id);
}
