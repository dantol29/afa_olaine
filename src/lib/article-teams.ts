import { eq, inArray } from "drizzle-orm";

import { db } from "@/db/client";
import { articleTeams, sports, teams } from "@/db/schema";
import { compareLatvian, compareTeamOrder } from "@/lib/ordering";
import type { ArticleTeam } from "@/lib/jaunumi";

/** Teams per article (an article can have several), by sport and in the club's team order inside it. Club-wide
 *  articles are absent from the map. Read apart from the articles, so a limit on those counts articles. */
export async function getTeamsByArticle(articleIds?: readonly number[]): Promise<Map<number, ArticleTeam[]>> {
  if (articleIds?.length === 0) return new Map();
  const rows = await db
    .select({ articleId: articleTeams.articleId, id: teams.id, name: teams.name, sort: teams.sort, sport: sports.name, isActive: teams.isActive })
    .from(articleTeams)
    .innerJoin(teams, eq(teams.id, articleTeams.teamId))
    .innerJoin(sports, eq(sports.id, teams.sportId))
    .where(articleIds === undefined ? undefined : inArray(articleTeams.articleId, [...articleIds]));

  const byArticle = new Map<number, ArticleTeam[]>();
  for (const { articleId, ...team } of rows) byArticle.set(articleId, [...(byArticle.get(articleId) ?? []), team]);
  for (const list of byArticle.values()) list.sort((a, b) => compareLatvian(a.sport, b.sport) || compareTeamOrder(a, b));
  return byArticle;
}

/** "U15, WU12"; a name the article has in two sports gets its sport added. */
export function articleTeamNames(list: readonly ArticleTeam[]): string {
  const shared = (name: string) => list.filter((team) => team.name === name).length > 1;
  return list.map((team) => (shared(team.name) ? `${team.name} (${team.sport})` : team.name)).join(", ");
}

/** "U15 (Futbols), U9 (Futzāls)": the admin's lists name each team's sport. */
export function teamNamesWithSport(list: readonly { name: string; sport: string }[]): string {
  return list.map((team) => `${team.name} (${team.sport})`).join(", ");
}
