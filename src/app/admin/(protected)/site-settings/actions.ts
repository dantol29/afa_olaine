"use server";

import { revalidatePath, updateTag } from "next/cache";

import { requireAdminSession } from "@/lib/auth";
import { PUBLIC_CONTENT_CACHE_TAG } from "@/lib/public-data-cache";
import { PAGES_AFTER_WRITE } from "@/lib/write/audit-write";

import { saveSiteSettings } from "./settings-writes";

/** Runs after a committed write. The footer renders on every public page via the root layout. */
function resetSettingsPages() {
  updateTag(PUBLIC_CONTENT_CACHE_TAG);
  for (const path of PAGES_AFTER_WRITE) revalidatePath(path);
  revalidatePath("/", "layout");
}

export async function updateSiteSettings(
  _prevState: { error?: string; success?: boolean } | undefined,
  formData: FormData,
): Promise<{ error?: string; success?: boolean }> {
  await requireAdminSession();
  const result = await saveSiteSettings(formData, resetSettingsPages);
  if ("error" in result) return result;
  return { success: true };
}
