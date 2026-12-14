"use server";

import { revalidatePath, updateTag } from "next/cache";
import { redirect } from "next/navigation";

import { savedHref } from "@/lib/admin-saved";
import { requireAdmin } from "@/lib/admin-session";
import { buildEventPreview } from "@/lib/event-preview-server";
import { PUBLIC_CONTENT_CACHE_TAG } from "@/lib/public-data-cache";
import { PAGES_AFTER_WRITE } from "@/lib/write/audit-write";

import { deleteEvent as deleteEventRow, saveEvent } from "./event-writes";

/** Runs after a committed write. Events show in /kalendars and on their own page. */
function resetEventPages() {
  updateTag(PUBLIC_CONTENT_CACHE_TAG);
  for (const path of PAGES_AFTER_WRITE) revalidatePath(path);
  revalidatePath("/kalendars");
  revalidatePath("/pasakumi/[slug]", "page");
  revalidatePath("/admin/events");
}

export async function createEvent(_prevState: { error?: string } | undefined, formData: FormData) {
  const user = await requireAdmin();
  const result = await saveEvent(null, formData, { userId: user.id, afterCommit: resetEventPages });
  if ("error" in result) return result;
  redirect(savedHref("/admin/events"));
}

export async function updateEvent(id: number, _prevState: { error?: string } | undefined, formData: FormData) {
  const user = await requireAdmin();
  const result = await saveEvent(id, formData, { userId: user.id, afterCommit: resetEventPages });
  if ("error" in result) return result;
  redirect(savedHref("/admin/events"));
}

export async function deleteEvent(id: number): Promise<{ error?: string }> {
  const user = await requireAdmin();
  const result = await deleteEventRow(id, { userId: user.id, afterCommit: resetEventPages });
  return "error" in result ? result : {};
}

/** «Priekšskatīt»: the event as its page would show it. Nothing is written. */
export async function prepareEventPreview(id: number | null, formData: FormData) {
  await requireAdmin();
  return buildEventPreview(id, formData);
}
