"use server";

import { revalidatePath, updateTag } from "next/cache";
import { redirect } from "next/navigation";

import { db } from "@/db/client";
import type { MergePlan } from "@/lib/admin-directory-write";
import { requireAdminSession } from "@/lib/auth";
import { PUBLIC_CONTENT_CACHE_TAG } from "@/lib/public-data-cache";
import { PAGES_AFTER_WRITE } from "@/lib/write/audit-write";

import {
  addOpponentAlias as addOpponentAliasRow, deleteOpponent as deleteOpponentRow, deleteOpponentAlias as deleteOpponentAliasRow,
  mergeOpponent as mergeOpponentRows, planOpponentMerge as planOpponentMergeRows, saveOpponent,
} from "./opponent-writes";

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

type FormState = { error?: string } | undefined;

export async function createOpponent(_prevState: FormState, formData: FormData) {
  await requireAdminSession();
  const result = await saveOpponent(null, formData, resetOpponentPages);
  if ("error" in result) return result;
  redirect(`/admin/pretinieki/${result.ok.id}`);
}

export async function updateOpponent(id: number, _prevState: FormState, formData: FormData) {
  await requireAdminSession();
  const result = await saveOpponent(id, formData, resetOpponentPages);
  if ("error" in result) return result;
  redirect(`/admin/pretinieki?veids=${result.ok.sportId}`);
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
  redirect(`/admin/pretinieki/${result.ok.targetId}`);
}
