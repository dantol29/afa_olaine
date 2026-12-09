import "server-only";
import { cachePublicData } from "@/lib/public-data-cache";
import { desc, eq, inArray, ne, type SQL } from "drizzle-orm";

import { db } from "@/db/client";
import { articles, photos, sports, staff, staffPositions, staffRoles, teams } from "@/db/schema";
import { articleAddress, articleIdFromAddress, articlePath } from "@/lib/article-path";
import { staffProfilePath } from "@/lib/club-paths";
import { loadArticleGallery } from "@/lib/gallery-server";
import { formatArticleDate, type Article, type ArticlePage } from "@/lib/jaunumi";
import { mainRole } from "@/lib/rules/staff-role";

// Articles with their cover (photos), team and its sport, and author (staff). An article without a team is club-wide;
// one without an author is signed by the club.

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
  teamId: teams.id,
  teamName: teams.name,
  teamSort: teams.sort,
  sportName: sports.name,
  authorId: staff.id,
  authorName: staff.name,
  authorVisible: staff.isVisible,
};

function selectArticles(where: SQL | undefined, limit?: number) {
  const query = db
    .select(articleColumns)
    .from(articles)
    .innerJoin(photos, eq(photos.id, articles.photoId))
    .leftJoin(teams, eq(teams.id, articles.teamId))
    .leftJoin(sports, eq(sports.id, teams.sportId))
    .leftJoin(staff, eq(staff.id, articles.authorStaffId))
    .where(where)
    .orderBy(...NEWEST_FIRST);
  return limit === undefined ? query : query.limit(limit);
}

type ArticleRow = Awaited<ReturnType<typeof selectArticles>>[number];

/** The main role name of each author (see rules/staff-role); authors without positions are not in the map. */
async function loadAuthorRoles(staffIds: number[]): Promise<Map<number, string>> {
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

function toArticle(row: ArticleRow, authorRoles: Map<number, string>): Article {
  return {
    id: row.id,
    slug: row.slug,
    path: articlePath(row),
    title: row.title,
    excerpt: row.excerpt,
    date: formatArticleDate(row.date),
    dateKey: row.date,
    category: row.category,
    team: row.teamName ?? undefined,
    teamId: row.teamId ?? undefined,
    teamSort: row.teamSort ?? undefined,
    teamSport: row.sportName ?? undefined,
    image: row.image,
    authorName: row.authorName ?? undefined,
    authorPosition: row.authorId === null ? undefined : authorRoles.get(row.authorId),
    // A hidden person has no public profile: the name is shown without a link (plan §6, hidden and former).
    authorPath: row.authorId !== null && row.authorVisible ? staffProfilePath(row.authorId) : undefined,
    body: row.body,
  };
}

async function toArticles(rows: ArticleRow[]): Promise<Article[]> {
  const authorIds = [...new Set(rows.flatMap((row) => (row.authorId === null ? [] : [row.authorId])))];
  const authorRoles = await loadAuthorRoles(authorIds);
  return rows.map((row) => toArticle(row, authorRoles));
}

/** All articles, newest first; `limit` keeps only the newest ones. */
export async function loadArticles(limit?: number): Promise<Article[]> {
  return toArticles(await selectArticles(undefined, limit));
}

/** All articles for the /jaunumi directory, newest first. */
export const getArticles = cachePublicData("articles", loadArticles);

/** The article an address opens, and whether the address is its current one (/jaunumi/<slug>-<id>); any other
 *  address that opens it moves there. Ids and slugs are kept by the translation to schema 1.0.0, so an address saved
 *  before it opens the same article. */
export async function loadArticleByAddress(address: string): Promise<{ article: ArticlePage; isCurrentAddress: boolean } | null> {
  const findOne = async (where: SQL) => (await selectArticles(where, 1))[0];
  const toResult = async (row: ArticleRow) => {
    const [article] = await toArticles([row]);
    return { article: { ...article, gallery: await loadArticleGallery(row.id) }, isCurrentAddress: articleAddress(row) === address };
  };
  // The current address first: "<slug>-<id>" with the id of this very article.
  const id = articleIdFromAddress(address);
  const byId = id === null ? undefined : await findOne(eq(articles.id, id));
  if (byId && articleAddress(byId) === address) return toResult(byId);
  // An old address was the slug alone (which may itself end in a number, such as a year or a score).
  const bySlug = await findOne(eq(articles.slug, address));
  if (bySlug) return toResult(bySlug);
  // The id with an older slug: the article was renamed after the address was shared.
  return byId ? toResult(byId) : null;
}

/** Public article data is shared across requests for 60 seconds and expires immediately after an admin content
 *  update. */
export const getArticleByAddress = cachePublicData("article-by-address", loadArticleByAddress);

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
