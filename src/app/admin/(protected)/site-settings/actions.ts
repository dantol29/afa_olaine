"use server";

import { eq, sql } from "drizzle-orm";
import { MAX_BODY_LENGTH, MAX_RAW_BODY_LENGTH } from "@/lib/content-limits";
import { richTextHasContent, sanitizeRichText } from "@/lib/rich-text";
import { revalidatePath, updateTag } from "next/cache";
import { PUBLIC_CONTENT_CACHE_TAG } from "@/lib/public-data-cache";

import { db } from "@/db/client";
import { siteSettings } from "@/db/schema";
import { requireAdminSession } from "@/lib/auth";
import { parseSettingsInput } from "@/lib/admin-input/site-settings";

import { deleteUploadedPhoto, saveUploadedPhoto } from "@/lib/uploads";

const SETTINGS_ID = 1;

export async function updateSiteSettings(
  _prevState: { error?: string; success?: boolean } | undefined,
  formData: FormData,
): Promise<{ error?: string; success?: boolean }> {
  await requireAdminSession();

  const parsed = parseSettingsInput(formData);
  if ("error" in parsed) return parsed;

  const rawDescription = formData.get("futsalDescription");
  let futsalDescription: string | null = null;
  if (typeof rawDescription === "string") {
    if (rawDescription.length > MAX_RAW_BODY_LENGTH) return { error: "Futzāla lapas apraksts ir pārāk garš." };
    const html = sanitizeRichText(rawDescription);
    if (html.length > MAX_BODY_LENGTH) return { error: "Futzāla lapas apraksts ir pārāk garš." };
    futsalDescription = richTextHasContent(html) ? html : "";
  }

  const photo = formData.get("homepagePhoto");
  const resetPhoto = formData.get("resetHomepagePhoto") === "on";
  let uploadedPhoto: string | null = null;
  let replacedPhotos: string[] = [];
  try {
    if (photo instanceof File && photo.size > 0) {
      uploadedPhoto = await saveUploadedPhoto(photo, "homepage");
    }
    await db.transaction(async (tx) => {
      await tx
        .insert(siteSettings)
        .values({ id: SETTINGS_ID, ...parsed, updatedAt: Date.now() })
        .onConflictDoUpdate({
          target: siteSettings.id,
          set: { ...parsed, updatedAt: Date.now() },
        });
      if (futsalDescription !== null) {
        await tx.run(sql`update site_settings set futsal_description = ${futsalDescription} where id = ${SETTINGS_ID}`);
      }
      if (uploadedPhoto || resetPhoto) {
        const [previous] = await tx.select({ photos: siteSettings.sakumlapasAtteli })
          .from(siteSettings)
          .where(eq(siteSettings.id, SETTINGS_ID));
        replacedPhotos = previous?.photos?.split("\n").map((url) => url.trim()) ?? [];
        await tx.update(siteSettings)
          .set({ sakumlapasAtteli: uploadedPhoto })
          .where(eq(siteSettings.id, SETTINGS_ID));
      }
    });
  } catch (error) {
    await deleteUploadedPhoto(uploadedPhoto);
    return { error: error instanceof Error ? error.message : "Iestatījumus neizdevās saglabāt." };
  }

  // The footer renders on every public page via the root layout.
  updateTag(PUBLIC_CONTENT_CACHE_TAG);
  revalidatePath("/", "layout");

  for (const url of replacedPhotos) {
    if (url.startsWith("/uploads/homepage/")) {
      await deleteUploadedPhoto(url).catch((error) => console.error("Could not remove the previous homepage photo", error));
    }
  }

  return { success: true } as const;
}
