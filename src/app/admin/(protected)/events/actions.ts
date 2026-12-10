"use server";

import { revalidatePath, updateTag } from "next/cache";
import { redirect } from "next/navigation";

import { savedHref } from "@/lib/admin-saved";
import { requireAdminSession } from "@/lib/auth";
import { PUBLIC_CONTENT_CACHE_TAG } from "@/lib/public-data-cache";
import { PAGES_AFTER_WRITE } from "@/lib/write/audit-write";

import { deleteEvent as deleteEventRow, saveEvent } from "./event-writes";

/** Runs after a committed write. Events show on the homepage block, /speles, /kalendars and their own page. */
function resetEventPages() {
  updateTag(PUBLIC_CONTENT_CACHE_TAG);
  for (const path of PAGES_AFTER_WRITE) revalidatePath(path);
  revalidatePath("/speles");
  revalidatePath("/kalendars");
  revalidatePath("/notikumi/[slug]", "page");
  revalidatePath("/admin/events");
}

export async function createEvent(_prevState: { error?: string } | undefined, formData: FormData) {
  await requireAdminSession();
  const result = await saveEvent(null, formData, resetEventPages);
  if ("error" in result) return result;
  redirect(savedHref("/admin/events"));
}

export async function updateEvent(id: number, _prevState: { error?: string } | undefined, formData: FormData) {
  await requireAdminSession();
  const result = await saveEvent(id, formData, resetEventPages);
  if ("error" in result) return result;
  redirect(savedHref("/admin/events"));
}

export async function deleteEvent(id: number): Promise<{ error?: string }> {
  await requireAdminSession();
  const result = await deleteEventRow(id, resetEventPages);
  return "error" in result ? result : {};
}
