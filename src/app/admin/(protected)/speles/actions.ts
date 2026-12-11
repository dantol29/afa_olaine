"use server";

import { eq } from "drizzle-orm";
import { revalidatePath, updateTag } from "next/cache";
import { redirect } from "next/navigation";

import { db } from "@/db/client";
import { opponents, photos } from "@/db/schema";
import type { BatchResult } from "@/lib/admin-batch-fields";
import { deletedHref, savedHref } from "@/lib/admin-saved";
import { requireAdminSession } from "@/lib/auth";
import { CLUB_CREST } from "@/lib/games-server";
import { getLogoBorderStripe } from "@/lib/logo-color";
import type { PreviewSide } from "@/lib/admin-preview";
import { PUBLIC_CONTENT_CACHE_TAG } from "@/lib/public-data-cache";
import { PAGES_AFTER_WRITE } from "@/lib/write/audit-write";

import { saveOpponent } from "../pretinieki/opponent-writes";
import { createFriendlyEntry as createFriendlyEntryRow, deleteGame as deleteGameRow, type GameSaveResult, saveGame, saveQuickScore as saveQuickScoreRow, swapGameSides as swapGameSidesRow } from "./game-writes";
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

/** "Samainīt saimniekus un viesus" of the game's card. */
export async function swapGameSides(gameId: number, expectedVersion: string): Promise<{ error?: string }> {
  await requireAdminSession();
  const result = await swapGameSidesRow(gameId, expectedVersion, resetGamePages);
  return "error" in result ? result : {};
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

/** "Jauns pretinieks" in the game form: made in the championship's sport and given back to the form, which picks it. */
export async function createGameOpponent(sportId: number, formData: FormData): Promise<{ ok: { id: number; name: string } } | { error: string }> {
  await requireAdminSession();
  const name = String(formData.get("name") ?? "").trim();
  const values = new FormData();
  values.set("name", name);
  values.set("sportId", String(sportId));
  const result = await saveOpponent(null, values, () => {
    resetGamePages();
    revalidatePath("/admin/pretinieki", "layout");
  });
  return "error" in result ? result : { ok: { id: result.ok.id, name } };
}

/**
 * The stripes of the previewed card's edges, home then away, drawn from the logos as the public card draws them. The
 * form names its sides, never an address: the server reads only logos it knows.
 */
export async function loadPreviewStripes(sides: PreviewSide[]): Promise<string[]> {
  await requireAdminSession();
  return Promise.all(sides.slice(0, 2).map(async (side) => {
    if (side.kind === "entry") return getLogoBorderStripe(side.id ? CLUB_CREST : undefined);
    const [opponent] = await db.select({ logoUrl: photos.url }).from(opponents)
      .leftJoin(photos, eq(photos.id, opponents.logoPhotoId)).where(eq(opponents.id, side.id));
    return getLogoBorderStripe(opponent?.logoUrl ?? undefined);
  }));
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
