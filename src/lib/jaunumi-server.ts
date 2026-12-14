import "server-only";
import { cachePublicData } from "@/lib/public-data-cache";
import { desc, eq, inArray, ne, type SQL } from "drizzle-orm";
import { cache } from "react";

import { db } from "@/db/client";
import { articles, photos, staff, staffPositions, staffRoles } from "@/db/schema";
import { articleAddress, articleIdFromAddress, articlePath } from "@/lib/article-path";
import { getTeamsByArticle } from "@/lib/article-teams";
import { loadArticleGallery } from "@/lib/gallery-server";
import { formatArticleDate, publicAuthor, type Article, type ArticlePage, type ArticleTeam } from "@/lib/jaunumi";
import { mainRole } from "@/lib/rules/staff-role";

// Articles with their cover (photos), teams and their sports, and author (staff). An article without a team is
// club-wide; one without an author is signed by the club.

const NEWEST_FIRST = [desc(articles.date), desc(articles.createdAt), desc(articles.id)];

const articleColumns = {
  id: articles.id,
  slug: articles.slug,
  title: articles.title,
  excerpt: articles.excerpt,
  date: articles.date,
  category: articles.category,
  body: articles.body,
  image: photos.url,
  authorId: staff.id,
  authorName: staff.name,
  authorVisible: staff.isVisible,
};

function selectArticles(where: SQL | undefined, limit?: number) {
  const query = db
    .select(articleColumns)
    .from(articles)
    .innerJoin(photos, eq(photos.id, articles.photoId))
    .leftJoin(staff, eq(staff.id, articles.authorStaffId))
    .where(where)
    .orderBy(...NEWEST_FIRST);
  return limit === undefined ? query : query.limit(limit);
}

type ArticleRow = Awaited<ReturnType<typeof selectArticles>>[number];

/** The main role name of each author (see rules/staff-role); authors without positions are not in the map. */
export async function loadAuthorRoles(staffIds: number[]): Promise<Map<number, string>> {
  if (staffIds.length === 0) return new Map();
  const rows = await db
    .select({ staffId: staffPositions.staffId, teamId: staffPositions.teamId, id: staffRoles.id, name: staffRoles.name, sortOrder: staffRoles.sortOrder })
    .from(staffPositions)
    .innerJoin(staffRoles, eq(staffRoles.id, staffPositions.roleId))
    .where(inArray(staffPositions.staffId, staffIds));
  const roles = new Map<number, string>();
  for (const staffId of new Set(rows.map((row) => row.staffId))) {
    const role = mainRole(rows.filter((row) => row.staffId === staffId).map(({ teamId, id, name, sortOrder }) => ({ teamId, role: { id, name, sortOrder } })));
    if (role) roles.set(staffId, role.name);
  }
  return roles;
}

function toArticle(row: ArticleRow, teams: ArticleTeam[], authorRoles: Map<number, string>): Article {
  return {
    id: row.id,
    slug: row.slug,
    path: articlePath(row),
    title: row.title,
    excerpt: row.excerpt,
    date: formatArticleDate(row.date),
    dateKey: row.date,
    category: row.category,
    teams,
    image: row.image,
    ...publicAuthor(
      row.authorId === null ? null : { id: row.authorId, name: row.authorName!, isVisible: row.authorVisible! },
      row.authorId === null ? undefined : authorRoles.get(row.authorId),
    ),
  };
}

async function toArticles(rows: ArticleRow[]): Promise<Article[]> {
  const authorIds = [...new Set(rows.flatMap((row) => (row.authorId === null ? [] : [row.authorId])))];
  const [authorRoles, teamsByArticle] = await Promise.all([loadAuthorRoles(authorIds), getTeamsByArticle(rows.map((row) => row.id))]);
  return rows.map((row) => toArticle(row, teamsByArticle.get(row.id) ?? [], authorRoles));
}

/** All articles, newest first; `limit` keeps only the newest ones. */
export async function loadArticles(limit?: number): Promise<Article[]> {
  return toArticles(await selectArticles(undefined, limit));
}

/** All articles for the /jaunumi directory, newest first. */
export const getArticles = cachePublicData("articles", loadArticles);

/** The id of the article an address opens. Its current address is /jaunumi/<slug>-<id>; any other address that opens
 *  it moves there. Ids and slugs are kept by the translation to schema 1.0.0, so an address saved before it opens the
 *  same article. Light lookups, never cached: see articleByAddress. */
export async function findArticleIdByAddress(address: string): Promise<number | null> {
  const findOne = async (where: SQL) => (await db.select({ id: articles.id, slug: articles.slug }).from(articles).where(where).limit(1))[0];
  // The current address first: "<slug>-<id>" with the id of this very article.
  const id = articleIdFromAddress(address);
  const byId = id === null ? undefined : await findOne(eq(articles.id, id));
  if (byId && articleAddress(byId) === address) return byId.id;
  // An old address was the slug alone (which may itself end in a number, such as a year or a score).
  const bySlug = await findOne(eq(articles.slug, address));
  if (bySlug) return bySlug.id;
  // The id with an older slug: the article was renamed after the address was shared.
  return byId?.id ?? null;
}

/** One article with its text and gallery, by id; null when there is none. */
export async function loadArticlePage(id: number): Promise<ArticlePage | null> {
  const [row] = await selectArticles(eq(articles.id, id), 1);
  if (!row) return null;
  const [article] = await toArticles([row]);
  return { ...article, body: row.body, gallery: await loadArticleGallery(row.id) };
}

/** The address is looked up first and only a found article is loaded through `loadPage`, by its id. The public
 *  cache writes a file per key, so keying it by the address would let any made-up address add one; keyed by
 *  id, an article has one entry however it is reached, and an address that opens nothing has none.
 *  Whether the address is current is judged by the loaded article itself: were it a moment older than the lookup,
 *  the page still never sends a visitor to the address it came from. */
export async function articleByAddress(address: string, loadPage: (id: number) => Promise<ArticlePage | null>): Promise<{ article: ArticlePage; isCurrentAddress: boolean } | null> {
  const id = await findArticleIdByAddress(address);
  const article = id === null ? null : await loadPage(id);
  return article ? { article, isCurrentAddress: articleAddress(article) === address } : null;
}

export function loadArticleByAddress(address: string) {
  return articleByAddress(address, loadArticlePage);
}

/** Public article data is shared across requests for 60 seconds and expires immediately after an admin content
 *  update. */
const getArticlePage = cachePublicData("article-page", loadArticlePage);

/** For the article page: its metadata and body share one lookup per request. */
export const getArticleByAddress = cache((address: string) => articleByAddress(address, getArticlePage));

export type RelatedArticle = { slug: string; path: string; title: string; date: string; image: string };

/** Other recent articles shown on an article detail page. */
export async function loadRelatedArticles(excludeSlug: string, limit: number = 4): Promise<RelatedArticle[]> {
  const rows = await selectArticles(ne(articles.slug, excludeSlug), limit);
  return rows.map((row) => ({
    slug: row.slug,
    path: articlePath(row),
    title: row.title,
    date: formatArticleDate(row.date),
    image: row.image,
  }));
}

export const getRelatedArticles = cachePublicData("related-articles", loadRelatedArticles);
