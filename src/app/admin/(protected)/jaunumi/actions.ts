"use server";

import { revalidatePath, updateTag } from "next/cache";
import { redirect } from "next/navigation";

import { savedHref } from "@/lib/admin-saved";
import { requireAdmin } from "@/lib/admin-session";
import { buildArticlePreview } from "@/lib/article-preview-server";
import { PUBLIC_CONTENT_CACHE_TAG } from "@/lib/public-data-cache";
import { PAGES_AFTER_WRITE } from "@/lib/write/audit-write";

import { deleteArticle as deleteArticleRow, saveArticle } from "./article-writes";

/** Runs after a committed write (Next allows cache resets only in Server Actions and Route Handlers). */
function resetArticlePages() {
  updateTag(PUBLIC_CONTENT_CACHE_TAG);
  for (const path of PAGES_AFTER_WRITE) revalidatePath(path);
  revalidatePath("/jaunumi/[slug]", "page");
  revalidatePath("/jaunumi");
  revalidatePath("/admin/jaunumi");
}

export async function createArticle(_prevState: { error?: string } | undefined, formData: FormData) {
  const user = await requireAdmin();
  const result = await saveArticle(null, formData, { userId: user.id, afterCommit: resetArticlePages });
  if ("error" in result) return result;
  redirect(savedHref("/admin/jaunumi"));
}

export async function updateArticle(id: number, _prevState: { error?: string } | undefined, formData: FormData) {
  const user = await requireAdmin();
  const result = await saveArticle(id, formData, { userId: user.id, afterCommit: resetArticlePages });
  if ("error" in result) return result;
  redirect(savedHref("/admin/jaunumi"));
}

export async function deleteArticle(id: number): Promise<{ error?: string }> {
  const user = await requireAdmin();
  const result = await deleteArticleRow(id, { userId: user.id, afterCommit: resetArticlePages });
  return "error" in result ? result : {};
}

/** «Priekšskatīt»: the article as its page would show it. Nothing is written. */
export async function prepareArticlePreview(id: number | null, formData: FormData) {
  await requireAdmin();
  return buildArticlePreview(id, formData);
}
