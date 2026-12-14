import "server-only";

import { eq } from "drizzle-orm";

import { db } from "@/db/client";
import { articles, photos, staff } from "@/db/schema";
import { CATEGORIES, parseArticleInput } from "@/lib/admin-input/articles";
import { articlePath } from "@/lib/article-path";
import { MAX_RAW_BODY_LENGTH } from "@/lib/content-limits";
import { GALLERY_LIST_FIELD, previewGallery, type SavedGalleryPhoto } from "@/lib/gallery-list";
import { loadArticleGalleryRows } from "@/lib/gallery-server";
import { formatArticleDate, publicAuthor, type ArticleCategory } from "@/lib/jaunumi";
import { loadAuthorRoles, loadRelatedArticles } from "@/lib/jaunumi-server";
import type { ArticlePreview } from "@/lib/page-preview";
import { sanitizeRichText } from "@/lib/rich-text";

// «Priekšskatīt» of a news article: the page the public one would be if the form (sent without its files) were saved
// now. Nothing is written. `id` is null for a new article; a chosen cover or gallery is put in by the browser.

async function loadSaved(id: number) {
  const [saved] = await db
    .select({ slug: articles.slug, image: photos.url })
    .from(articles)
    .innerJoin(photos, eq(photos.id, articles.photoId))
    .where(eq(articles.id, id));
  return saved ?? null;
}

async function loadAuthor(staffId: number) {
  if (!Number.isSafeInteger(staffId) || staffId <= 0) return {};
  const [author] = await db.select({ id: staff.id, name: staff.name, isVisible: staff.isVisible }).from(staff).where(eq(staff.id, staffId));
  if (!author) return {};
  return publicAuthor(author, (await loadAuthorRoles([staffId])).get(staffId));
}

export async function buildArticlePreview(
  id: number | null, data: FormData,
): Promise<ArticlePreview & { problems: string[]; savedGallery: SavedGalleryPhoto[] }> {
  const text = (name: string) => String(data.get(name) ?? "").trim();
  const saved = id === null ? null : await loadSaved(id);
  const parsed = parseArticleInput(data);
  const problems = parsed.error === undefined ? [] : [`Saglabāt vēl nevarēs: ${parsed.error}`];
  const rawBody = String(data.get("body") ?? "");
  const date = text("date");
  const category = text("category");
  const path = saved ? articlePath({ slug: saved.slug, id: id! }) : null;
  const [author, rows, related] = await Promise.all([
    loadAuthor(Number(data.get("authorStaffId"))),
    saved ? loadArticleGalleryRows(id!) : [],
    loadRelatedArticles(saved?.slug ?? "", 3),
  ]);
  const { gallery, problem } = previewGallery(data.get(GALLERY_LIST_FIELD), rows);
  if (problem) problems.push(`Saglabāt vēl nevarēs: ${problem}`);
  return {
    article: {
      id: id ?? 0,
      slug: saved?.slug ?? "",
      path: path ?? "/jaunumi",
      title: text("title") || "Virsraksts",
      excerpt: text("excerpt"),
      date: /^\d{4}-\d{2}-\d{2}$/.test(date) ? formatArticleDate(date) : "",
      dateKey: date,
      category: ((CATEGORIES as readonly string[]).includes(category) ? category : "") as ArticleCategory,
      teams: [],
      image: saved?.image ?? "",
      body: "",
      gallery,
      ...author,
    },
    bodyHtml: rawBody.length > MAX_RAW_BODY_LENGTH ? "" : sanitizeRichText(rawBody),
    related,
    shareAddress: path,
    problems,
    savedGallery: rows.map(({ id: rowId, src, alt }) => ({ id: rowId, src, alt })),
  };
}
