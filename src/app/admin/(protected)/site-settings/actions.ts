"use server";

import { revalidatePath, updateTag } from "next/cache";

import { requireAdmin } from "@/lib/admin-session";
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
  const user = await requireAdmin();
  const result = await saveSiteSettings(formData, { userId: user.id, afterCommit: resetSettingsPages });
  if ("error" in result) return result;
  return { success: true };
}
