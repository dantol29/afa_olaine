import { eq } from "drizzle-orm";
import { notFound } from "next/navigation";

import { RecordCard } from "@/components/admin/record-card";
import { db } from "@/db/client";
import { articles, articleTeams, photos } from "@/db/schema";
import { getAuthorOptions, getTeamGroups } from "@/lib/admin-form-hints";
import { requireAdmin } from "@/lib/admin-session";
import { loadArticleGalleryRows } from "@/lib/gallery-server";

import { ArticleForm } from "./article-form";

async function findArticle(articleId: number) {
  const [article] = await db
    .select({
      id: articles.id,
      title: articles.title,
      excerpt: articles.excerpt,
      date: articles.date,
      category: articles.category,
      authorStaffId: articles.authorStaffId,
      body: articles.body,
      image: photos.url,
    })
    .from(articles)
    .innerJoin(photos, eq(photos.id, articles.photoId))
    .where(eq(articles.id, articleId));
  if (!article) return null;
  const [teamRows, gallery] = await Promise.all([
    db.select({ teamId: articleTeams.teamId }).from(articleTeams).where(eq(articleTeams.articleId, article.id)),
    loadArticleGalleryRows(article.id),
  ]);
  return { ...article, teamIds: teamRows.map((row) => row.teamId), gallery: gallery.map(({ id, src, caption }) => ({ id, src, caption: caption ?? "" })) };
}

export default async function AdminArticleFormPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ tab?: string }>;
}) {
  await requireAdmin();
  const [{ id }, { tab }] = await Promise.all([params, searchParams]);
  const [teamGroups, authorOptions] = await Promise.all([getTeamGroups(), getAuthorOptions()]);

  if (id === "new") {
    return <ArticleForm mode="create" teamGroups={teamGroups} authorOptions={authorOptions} />;
  }

  const articleId = Number(id);
  if (!Number.isSafeInteger(articleId)) notFound();
  const article = await findArticle(articleId);
  if (!article) notFound();

  return (
    <RecordCard title={article.title} basePath={`/admin/jaunumi/${article.id}`} table={articles} recordId={article.id} tab={tab}>
      <ArticleForm
        mode="edit"
        article={article}
        teamGroups={teamGroups}
        authorOptions={authorOptions}
      />
    </RecordCard>
  );
}
