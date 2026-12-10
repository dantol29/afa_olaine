"use server";

import { revalidatePath, updateTag } from "next/cache";
import { redirect } from "next/navigation";

import { db } from "@/db/client";
import { currentDeleteBlocker } from "@/lib/admin-delete-blockers";
import type { MergePlan } from "@/lib/admin-directory-write";
import { parseOurEntryTarget } from "@/lib/admin-input/our-entry";
import { savedHref } from "@/lib/admin-saved";
import { MANUAL_SOURCE_HINT } from "@/lib/admin-sync/manual-source-hint";
import { requireAdminSession } from "@/lib/auth";
import { PUBLIC_CONTENT_CACHE_TAG } from "@/lib/public-data-cache";
import { PAGES_AFTER_WRITE } from "@/lib/write/audit-write";

import {
  addOpponentAlias as addOpponentAliasRow, deleteOpponent as deleteOpponentRow, deleteOpponentAlias as deleteOpponentAliasRow,
  mergeOpponent as mergeOpponentRows, planOpponentMerge as planOpponentMergeRows, saveOpponent,
} from "./opponent-writes";
import { type OurEntryPlan, planOurEntry as planOurEntryRows, saveOurEntry as saveOurEntryRows } from "./our-entry-writes";

/**
 * Runs after a committed write. An opponent shows with every game (name and logo in lists, cards, the homepage), so
 * the whole site is reset, then the admin screens.
 */
function resetOpponentPages() {
  updateTag(PUBLIC_CONTENT_CACHE_TAG);
  for (const path of PAGES_AFTER_WRITE) revalidatePath(path);
  revalidatePath("/", "layout");
  revalidatePath("/admin/pretinieki", "layout");
}

type FormState = { error?: string; message?: string } | undefined;

export async function createOpponent(_prevState: FormState, formData: FormData) {
  await requireAdminSession();
  const result = await saveOpponent(null, formData, resetOpponentPages);
  if ("error" in result) return result;
  redirect(savedHref(`/admin/pretinieki/${result.ok.id}`));
}

export async function updateOpponent(id: number, _prevState: FormState, formData: FormData) {
  await requireAdminSession();
  const result = await saveOpponent(id, formData, resetOpponentPages);
  if ("error" in result) return result;
  redirect(savedHref(`/admin/pretinieki?veids=${result.ok.sportId}`));
}

export async function deleteOpponent(id: number): Promise<FormState> {
  await requireAdminSession();
  const result = await deleteOpponentRow(id, resetOpponentPages);
  return "error" in result ? result : {};
}

export async function addOpponentAlias(opponentId: number, _prevState: FormState, formData: FormData): Promise<FormState> {
  await requireAdminSession();
  const result = await addOpponentAliasRow(opponentId, formData, resetOpponentPages);
  return "error" in result ? result : {};
}

export async function deleteOpponentAlias(aliasId: number): Promise<FormState> {
  await requireAdminSession();
  const result = await deleteOpponentAliasRow(aliasId, resetOpponentPages);
  return "error" in result ? result : {};
}

/** "Apvienot ar…" → "Pārbaudīt": what the merge moves; nothing is written. */
export async function planOpponentMerge(opponentId: number, targetId: number): Promise<{ ok: MergePlan } | { error: string }> {
  await requireAdminSession();
  return planOpponentMergeRows(opponentId, targetId, db);
}

export async function mergeOpponent(opponentId: number, _prevState: FormState, formData: FormData): Promise<FormState> {
  await requireAdminSession();
  const result = await mergeOpponentRows(opponentId, formData, resetOpponentPages);
  if ("error" in result) return result;
  redirect(savedHref(`/admin/pretinieki/${result.ok.targetId}`));
}

/** "Tā ir mūsu komanda" → "Pārbaudīt": what moving the opponent's games to our entry changes; nothing is written. */
export async function planOurEntry(
  opponentId: number, input: { championshipId: string; entryId: string; name: string; teamIds: string[] },
): Promise<{ ok: OurEntryPlan } | { error: string }> {
  await requireAdminSession();
  const parsed = parseOurEntryTarget(input);
  if (parsed.error !== undefined) return { error: parsed.error };
  return planOurEntryRows(opponentId, parsed.target, db);
}

/** "Tā ir mūsu komanda" → "Saglabāt". A deleted opponent leads to the entry's card; a kept one stays on its card. */
export async function saveOurEntry(opponentId: number, _prevState: FormState, formData: FormData): Promise<FormState> {
  await requireAdminSession();
  const result = await saveOurEntryRows(opponentId, formData, resetOpponentPages);
  if ("error" in result) return result;
  if (result.ok.opponentRemoved) redirect(savedHref(`/admin/cempionati/pieteikums/${result.ok.entryId}`));
  return {
    message: result.ok.rereads > 0
      ? `Saglabāts. Spēļu protokolus (${result.ok.rereads}) nolasīs vēlreiz nākamā ielāde; ${MANUAL_SOURCE_HINT}.`
      : "Saglabāts.",
  };
}

/** Asked before the delete is confirmed; reads only. */
export async function checkOpponentDelete(id: number): Promise<string | null> {
  await requireAdminSession();
  return currentDeleteBlocker("opponent", id);
}
