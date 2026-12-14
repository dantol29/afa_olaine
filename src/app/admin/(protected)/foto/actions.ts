"use server";

import { revalidatePath } from "next/cache";

import { requireOwner } from "@/lib/admin-session";

import { deleteOrphanFiles } from "./orphan-files";
import { deleteUnusedPhotos } from "./photo-writes";

/** `message` is what the saved notice says; photos in use are on no public page before or after, so none is reset. */
export async function deletePhotos(ids: number[]): Promise<{ error?: string; message?: string }> {
  const owner = await requireOwner();
  const result = await deleteUnusedPhotos(ids, { userId: owner.id, afterCommit: () => revalidatePath("/admin/foto") });
  if ("error" in result) return { error: result.error };
  const { deleted, inUse, gone, filesLeft } = result.ok;
  return {
    message: [
      deleted > 0 && `Dzēsti foto: ${deleted}.`,
      inUse > 0 && `Nedzēsti foto: ${inUse}. Tos tikmēr sāka izmantot.`,
      gone > 0 && `Jau bija izdzēsti: ${gone}.`,
      filesLeft > 0 && `Failus neizdevās izdzēst no servera: ${filesLeft}.`,
    ].filter(Boolean).join(" "),
  };
}

export async function deleteFiles(paths: string[]): Promise<{ error?: string; message?: string }> {
  const owner = await requireOwner();
  const result = await deleteOrphanFiles(paths, { userId: owner.id, afterCommit: () => revalidatePath("/admin/foto") });
  if ("error" in result) return { error: result.error };
  const { deleted, kept, failed } = result.ok;
  return {
    message: [
      deleted > 0 && `Dzēsti faili: ${deleted}.`,
      kept > 0 && `Nedzēsti faili: ${kept}. Tos tikmēr sāka izmantot, vai to vairs nav.`,
      failed > 0 && `Failus neizdevās izdzēst no servera: ${failed}.`,
    ].filter(Boolean).join(" "),
  };
}
