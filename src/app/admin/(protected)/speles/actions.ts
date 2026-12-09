"use server";

import { revalidatePath, updateTag } from "next/cache";
import { redirect } from "next/navigation";

import { requireAdminSession } from "@/lib/auth";
import { PUBLIC_CONTENT_CACHE_TAG } from "@/lib/public-data-cache";
import { PAGES_AFTER_WRITE } from "@/lib/write/audit-write";

import { createFriendlyEntry as createFriendlyEntryRow, deleteGame as deleteGameRow, type GameSaveResult, saveGame, saveQuickScore as saveQuickScoreRow } from "./game-writes";
import {
  deleteGameEvent as deleteGameEventRow, moveGameEvent as moveGameEventRow, removeGameStaffRow as removeGameStaffRowById,
  removeLineupRow as removeLineupRowById, removeReferee as removeRefereeById, saveGameEvent as saveGameEventRow,
  saveGameStaffRow as saveGameStaffRowFields, saveLineupRow as saveLineupRowFields, saveReferee as saveRefereeRow,
  updateLineupRow as updateLineupRowFields,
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
  redirect(`/admin/speles/${result.ok.id}`);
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
  redirect("/admin/speles");
}

/** "Izveidot pieteikumu" in the game form: the entry comes back to the form, which then picks it. */
export async function createGameEntry(championshipId: number, formData: FormData): Promise<{ ok: { id: number; name: string } } | { error: string }> {
  await requireAdminSession();
  return createFriendlyEntryRow(championshipId, formData, resetGamePages);
}

export async function saveGameEvent(gameId: number, eventId: number | null, _prevState: FormState, formData: FormData): Promise<FormState> {
  await requireAdminSession();
  const result = await saveGameEventRow(gameId, eventId, formData, resetGamePages);
  return "error" in result ? result : { message: eventId === null ? "Notikums pievienots." : "Saglabāts." };
}

export async function deleteGameEvent(eventId: number): Promise<FormState> {
  await requireAdminSession();
  const result = await deleteGameEventRow(eventId, resetGamePages);
  return "error" in result ? result : {};
}

export async function moveGameEvent(eventId: number, direction: "up" | "down"): Promise<FormState> {
  await requireAdminSession();
  const result = await moveGameEventRow(eventId, direction, resetGamePages);
  return "error" in result ? result : {};
}

export async function addLineupRow(gameId: number, _prevState: FormState, formData: FormData): Promise<FormState> {
  await requireAdminSession();
  const result = await saveLineupRowFields(gameId, formData, resetGamePages);
  return "error" in result ? result : { message: "Pievienots." };
}

export async function updateLineupRow(rowId: number, _prevState: FormState, formData: FormData): Promise<FormState> {
  await requireAdminSession();
  const result = await updateLineupRowFields(rowId, formData, resetGamePages);
  return "error" in result ? result : { message: "Saglabāts." };
}

export async function removeLineupRow(rowId: number): Promise<FormState> {
  await requireAdminSession();
  const result = await removeLineupRowById(rowId, resetGamePages);
  return "error" in result ? result : {};
}

export async function addGameStaffRow(gameId: number, _prevState: FormState, formData: FormData): Promise<FormState> {
  await requireAdminSession();
  const result = await saveGameStaffRowFields(gameId, formData, resetGamePages);
  return "error" in result ? result : { message: "Pievienots." };
}

export async function removeGameStaffRow(rowId: number): Promise<FormState> {
  await requireAdminSession();
  const result = await removeGameStaffRowById(rowId, resetGamePages);
  return "error" in result ? result : {};
}

export async function addReferee(gameId: number, _prevState: FormState, formData: FormData): Promise<FormState> {
  await requireAdminSession();
  const result = await saveRefereeRow(gameId, formData, resetGamePages);
  return "error" in result ? result : { message: "Pievienots." };
}

export async function removeReferee(rowId: number): Promise<FormState> {
  await requireAdminSession();
  const result = await removeRefereeById(rowId, resetGamePages);
  return "error" in result ? result : {};
}
