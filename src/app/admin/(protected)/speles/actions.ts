"use server";

import { revalidatePath, updateTag } from "next/cache";
import { redirect } from "next/navigation";

import type { BatchResult } from "@/lib/admin-batch-fields";
import { deletedHref, savedHref } from "@/lib/admin-saved";
import { requireAdminSession } from "@/lib/auth";
import { PUBLIC_CONTENT_CACHE_TAG } from "@/lib/public-data-cache";
import { PAGES_AFTER_WRITE } from "@/lib/write/audit-write";

import { createFriendlyEntry as createFriendlyEntryRow, deleteGame as deleteGameRow, type GameSaveResult, saveGame, saveQuickScore as saveQuickScoreRow } from "./game-writes";
import {
  saveGameStaffChanges as saveGameStaffRows, saveLineupChanges as saveLineupRows, saveProtocolChanges as saveProtocolRows,
} from "./protocol-writes";

/**
 * Runs after a committed write. A game shows on the lists, the game and team pages, calendars, the homepage and in the
 * profiles of its players (goals), so the whole site is reset, then the admin screens that show it.
 */
function resetGamePages() {
  updateTag(PUBLIC_CONTENT_CACHE_TAG);
  for (const path of PAGES_AFTER_WRITE) revalidatePath(path);
  revalidatePath("/", "layout");
  revalidatePath("/admin/speles", "layout");
  revalidatePath("/admin/cempionati", "layout");
  revalidatePath("/admin/speletaji", "layout");
  revalidatePath("/admin");
}

export type GameFormState = { error?: string; message?: string; isClash?: boolean } | undefined;
type FormState = { error?: string; message?: string } | undefined;

function formStateOf(result: GameSaveResult): GameFormState {
  return "error" in result ? { error: result.error, isClash: "clashes" in result && result.clashes.length > 0 } : undefined;
}

export async function createGame(_prevState: GameFormState, formData: FormData): Promise<GameFormState> {
  await requireAdminSession();
  const result = await saveGame(null, formData, resetGamePages);
  if ("error" in result) return formStateOf(result);
  redirect(savedHref(`/admin/speles/${result.ok.id}`));
}

export async function updateGame(id: number, _prevState: GameFormState, formData: FormData): Promise<GameFormState> {
  await requireAdminSession();
  const result = await saveGame(id, formData, resetGamePages);
  return "error" in result ? formStateOf(result) : { message: "Saglabāts." };
}

/** The quick score entry of the admin home: the score of a played game that has none. */
export async function saveQuickScore(gameId: number, _prevState: FormState, formData: FormData): Promise<FormState> {
  await requireAdminSession();
  const result = await saveQuickScoreRow(gameId, formData, resetGamePages);
  return "error" in result ? result : { message: "Saglabāts." };
}

/** Deletes from the game's own card, so a success leaves for the list. */
export async function deleteGame(id: number): Promise<FormState> {
  await requireAdminSession();
  const result = await deleteGameRow(id, resetGamePages);
  if ("error" in result) return result;
  redirect(deletedHref("/admin/speles"));
}

/** "Izveidot pieteikumu" in the game form: the entry comes back to the form, which then picks it. */
export async function createGameEntry(championshipId: number, formData: FormData): Promise<{ ok: { id: number; name: string } } | { error: string }> {
  await requireAdminSession();
  return createFriendlyEntryRow(championshipId, formData, resetGamePages);
}

// The three protocol tabs: each saves its collected edits at once.

export async function saveProtocolChanges(gameId: number, formData: FormData): Promise<BatchResult> {
  await requireAdminSession();
  const result = await saveProtocolRows(gameId, formData, resetGamePages);
  return "error" in result ? result : {};
}

export async function saveLineupChanges(gameId: number, formData: FormData): Promise<BatchResult> {
  await requireAdminSession();
  const result = await saveLineupRows(gameId, formData, resetGamePages);
  return "error" in result ? result : {};
}

export async function saveGameStaffChanges(gameId: number, formData: FormData): Promise<BatchResult> {
  await requireAdminSession();
  const result = await saveGameStaffRows(gameId, formData, resetGamePages);
  return "error" in result ? result : {};
}
