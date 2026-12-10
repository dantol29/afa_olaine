"use server";

import { revalidatePath, updateTag } from "next/cache";
import { redirect } from "next/navigation";

import { savedHref } from "@/lib/admin-saved";
import { requireAdminSession } from "@/lib/auth";
import { PUBLIC_CONTENT_CACHE_TAG } from "@/lib/public-data-cache";
import { PAGES_AFTER_WRITE } from "@/lib/write/audit-write";

import { deletePartner as deletePartnerRow, savePartner } from "./partner-writes";

/** Runs after a committed write. Partners are in the footer of every page and in the homepage marquee. */
function resetPartnerPages() {
  updateTag(PUBLIC_CONTENT_CACHE_TAG);
  for (const path of PAGES_AFTER_WRITE) revalidatePath(path);
  revalidatePath("/", "layout");
  revalidatePath("/admin/partners");
}

export async function createPartner(_prevState: { error?: string } | undefined, formData: FormData) {
  await requireAdminSession();
  const result = await savePartner(null, formData, resetPartnerPages);
  if ("error" in result) return result;
  redirect(savedHref("/admin/partners"));
}

export async function updatePartner(id: number, _prevState: { error?: string } | undefined, formData: FormData) {
  await requireAdminSession();
  const result = await savePartner(id, formData, resetPartnerPages);
  if ("error" in result) return result;
  redirect(savedHref("/admin/partners"));
}

export async function deletePartner(id: number): Promise<{ error?: string }> {
  await requireAdminSession();
  const result = await deletePartnerRow(id, resetPartnerPages);
  return "error" in result ? result : {};
}
