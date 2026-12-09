import { desc, eq } from "drizzle-orm";
import { Newspaper, Pencil } from "lucide-react";
import Image from "next/image";
import { AdminLink } from "@/components/admin/admin-link";

import { DeleteButton } from "@/components/admin/delete-button";
import { AdminSearch } from "@/components/admin/admin-search";
import { db } from "@/db/client";
import { articles, photos, teams } from "@/db/schema";

import { deleteArticle } from "./actions";
import { formatDate, formatFullDate } from "@/lib/date-display";

export default async function AdminArticlesPage() {
  const rows = await db
    .select({ id: articles.id, title: articles.title, date: articles.date, category: articles.category, image: photos.url, teamName: teams.name })
    .from(articles)
    .innerJoin(photos, eq(photos.id, articles.photoId))
    .leftJoin(teams, eq(teams.id, articles.teamId))
    .orderBy(desc(articles.date), desc(articles.createdAt));

  return (
    <div>
      <div className="mb-6 flex items-center justify-between">
        <h1 className="text-2xl font-extrabold text-club-navy">Jaunumi</h1>
        <AdminLink
          href="/admin/jaunumi/new"
          className="rounded-lg bg-club-red px-4 py-2 text-sm font-semibold text-white hover:bg-club-red-dark"
        >
          + Pievienot
        </AdminLink>
      </div>
      <AdminSearch placeholder="Meklēt jaunumus…" />

      {rows.length === 0 ? (
        <p className="rounded-xl bg-white p-8 text-center text-sm text-slate-400 shadow-sm">
          Vēl nav neviena raksta.
        </p>
      ) : (
        <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5">
          {rows.map((article) => (
            <div
              key={article.id}
              data-admin-search-item={`${article.title} ${article.date} ${formatFullDate(article.date)} ${article.category} ${article.teamName ?? ""}`}
              className="overflow-hidden rounded-xl border border-slate-200 bg-white shadow-sm"
            >
              <div className="relative aspect-video bg-club-gray-light">
                {article.image ? (
                  <Image
                    src={article.image}
                    alt={article.title}
                    fill
                    sizes="(min-width: 1280px) 20vw, (min-width: 1024px) 25vw, (min-width: 640px) 33vw, 50vw"
                    className="object-cover"
                  />
                ) : (
                  <div className="flex h-full w-full items-center justify-center">
                    <Newspaper className="h-10 w-10 text-club-muted" strokeWidth={1.5} />
                  </div>
                )}
              </div>
              <div className="p-3">
                <p className="truncate text-sm font-semibold text-club-navy">{article.title}</p>
                <p className="text-xs text-slate-400">{formatDate(article.date)}</p>
                <p className="mt-1 truncate text-xs font-semibold text-club-red">
                  {article.category}
                  {article.teamName ? ` · ${article.teamName}` : ""}
                </p>
                <div className="mt-3 flex items-center justify-end gap-2 border-t border-slate-100 pt-2">
                  <AdminLink
                    href={`/admin/jaunumi/${article.id}`}
                    aria-label={`Rediģēt rakstu "${article.title}"`}
                    title="Rediģēt"
                    className="flex h-8 w-8 items-center justify-center rounded-lg text-club-navy transition hover:bg-club-gray-light"
                  >
                    <Pencil className="h-4 w-4" />
                  </AdminLink>
                  <DeleteButton
                    action={deleteArticle.bind(null, article.id)}
                    confirmMessage={`Dzēst rakstu "${article.title}"?`}
                  />
                </div>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
