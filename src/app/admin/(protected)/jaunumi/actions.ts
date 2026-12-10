"use server";

import { revalidatePath, updateTag } from "next/cache";
import { redirect } from "next/navigation";

import { savedHref } from "@/lib/admin-saved";
import { requireAdminSession } from "@/lib/auth";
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
  await requireAdminSession();
  const result = await saveArticle(null, formData, resetArticlePages);
  if ("error" in result) return result;
  redirect(savedHref("/admin/jaunumi"));
}

export async function updateArticle(id: number, _prevState: { error?: string } | undefined, formData: FormData) {
  await requireAdminSession();
  const result = await saveArticle(id, formData, resetArticlePages);
  if ("error" in result) return result;
  redirect(savedHref("/admin/jaunumi"));
}

export async function deleteArticle(id: number): Promise<{ error?: string }> {
  await requireAdminSession();
  const result = await deleteArticleRow(id, resetArticlePages);
  return "error" in result ? result : {};
}
