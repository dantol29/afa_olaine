import { desc, eq } from "drizzle-orm";
import { Newspaper } from "lucide-react";
import Image from "next/image";
import { AdminLink } from "@/components/admin/admin-link";

import { DeleteAction } from "@/components/admin/delete-action";
import { AdminSearch } from "@/components/admin/admin-search";
import { CountLabel } from "@/components/admin/count-label";
import { TextLink } from "@/components/admin/text-link";
import { db } from "@/db/client";
import { articles, photos } from "@/db/schema";
import { requireAdmin } from "@/lib/admin-session";
import { teamNamesWithSport, getTeamsByArticle } from "@/lib/article-teams";

import { deleteArticle } from "./actions";
import { formatDate, formatFullDate } from "@/lib/date-display";

export default async function AdminArticlesPage() {
  await requireAdmin();
  const [found, teamsByArticle] = await Promise.all([
    db
      .select({ id: articles.id, title: articles.title, date: articles.date, category: articles.category, image: photos.url })
      .from(articles)
      .innerJoin(photos, eq(photos.id, articles.photoId))
      .orderBy(desc(articles.date), desc(articles.createdAt)),
    getTeamsByArticle(),
  ]);
  const rows = found.map((article) => ({ ...article, teamNames: teamNamesWithSport(teamsByArticle.get(article.id) ?? []) }));

  return (
    <div>
      <div className="mb-6 flex items-center justify-between">
        <h1 className="text-2xl font-extrabold text-club-navy"><CountLabel label="Jaunumi" count={rows.length} /></h1>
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
              data-admin-search-item={`${article.title} ${article.date} ${formatFullDate(article.date)} ${article.category} ${article.teamNames}`}
              className="overflow-hidden rounded-xl border border-slate-200 bg-white shadow-sm"
            >
              {/* The picture opens the article too; the title beside it is the link read aloud and reached by keyboard. */}
              <AdminLink href={`/admin/jaunumi/${article.id}`} tabIndex={-1} aria-hidden="true" className="relative block aspect-video bg-club-gray-light">
                {article.image ? (
                  <Image
                    src={article.image}
                    alt={article.title}
                    fill
                    sizes="(min-width: 1280px) 20vw, (min-width: 1024px) 25vw, (min-width: 640px) 33vw, 50vw"
                    className="object-contain"
                  />
                ) : (
                  <div className="flex h-full w-full items-center justify-center">
                    <Newspaper className="h-10 w-10 text-club-muted" strokeWidth={1.5} />
                  </div>
                )}
              </AdminLink>
              <div className="p-3">
                <p className="truncate text-sm font-semibold text-club-navy"><TextLink href={`/admin/jaunumi/${article.id}`}>{article.title}</TextLink></p>
                <p className="text-xs text-slate-400">{formatDate(article.date)}</p>
                <p className="mt-1 break-words text-xs font-semibold text-club-red">
                  {article.category}
                  {article.teamNames ? ` · ${article.teamNames}` : ""}
                </p>
                <div className="mt-3 flex items-center justify-end gap-2 border-t border-slate-100 pt-2">
                  <DeleteAction
                    compact
                    action={deleteArticle.bind(null, article.id)}
                    title={`Dzēst rakstu „${article.title}”?`}
                    siteEffects={["Raksts vairs nebūs redzams."]}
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
