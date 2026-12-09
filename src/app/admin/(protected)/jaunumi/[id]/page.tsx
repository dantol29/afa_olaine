import { eq } from "drizzle-orm";
import { notFound } from "next/navigation";

import { db } from "@/db/client";
import { articles, photos } from "@/db/schema";
import { getAuthorOptions, getTeamOptions } from "@/lib/admin-form-hints";
import { loadArticleGallery } from "@/lib/gallery-server";

import { ArticleForm } from "./article-form";

async function findArticle(articleId: number) {
  const [article] = await db
    .select({
      id: articles.id,
      title: articles.title,
      excerpt: articles.excerpt,
      date: articles.date,
      category: articles.category,
      teamId: articles.teamId,
      authorStaffId: articles.authorStaffId,
      body: articles.body,
      image: photos.url,
    })
    .from(articles)
    .innerJoin(photos, eq(photos.id, articles.photoId))
    .where(eq(articles.id, articleId));
  if (!article) return null;
  const gallery = await loadArticleGallery(article.id);
  return { ...article, gallery: gallery.map((photo) => photo.src) };
}

export default async function AdminArticleFormPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  const [teamOptions, authorOptions] = await Promise.all([getTeamOptions(), getAuthorOptions()]);

  if (id === "new") {
    return <ArticleForm mode="create" teamOptions={teamOptions} authorOptions={authorOptions} />;
  }

  const articleId = Number(id);
  if (!Number.isSafeInteger(articleId)) notFound();
  const article = await findArticle(articleId);
  if (!article) notFound();

  return (
    <ArticleForm
      mode="edit"
      article={article}
      teamOptions={teamOptions}
      authorOptions={authorOptions}
    />
  );
}
