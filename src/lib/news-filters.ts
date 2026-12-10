// Pure rules for the public /jaunumi filters, shared by the server page and the client component so both read a
// URL such as ?komanda=3&kategorija=speles the same way. A value that does not match anything means "no filter".
import { compareLatvian, compareTeamOrder } from "@/lib/ordering";
import type { ArticleCategory, ArticleTeam } from "@/lib/jaunumi";
import { parseIdParam } from "@/lib/url-state";

export const NEWS_CATEGORY_PARAM = "kategorija";

/** Plain-ASCII URL codes for the categories, so a link does not carry Latvian letters. */
const CATEGORY_CODES: Record<ArticleCategory, string> = {
  Klubs: "klubs",
  Komandas: "komandas",
  Spēles: "speles",
  Treniņi: "trenini",
  Pasākumi: "pasakumi",
};

type FilterableArticle = { category: ArticleCategory; teams: readonly ArticleTeam[] };

/** A team filter option; `sport` tells apart teams of the same name in two sports. */
export type NewsTeamOption = { id: number; name: string; sport: string };

export function categoryCode(category: ArticleCategory): string {
  return CATEGORY_CODES[category];
}

/** The category for a URL code, or null when it is missing, unknown or not used by any article. */
export function parseCategoryParam(value: string | null | undefined, options: readonly ArticleCategory[]): ArticleCategory | null {
  return options.find((category) => CATEGORY_CODES[category] === value) ?? null;
}

/** Every distinct active team that has an article, by sport and in the admin team order inside it. Club-wide articles
 *  have no team and are not listed. An inactive team is in no drop-down; its articles stay in the unfiltered list, and
 *  an address naming it means "no filter". */
export function newsTeamOptions(articles: readonly FilterableArticle[]): NewsTeamOption[] {
  const teams = new Map(articles.flatMap((article) => article.teams).filter((team) => team.isActive).map((team) => [team.id, team]));
  return [...teams.values()]
    .sort((a, b) => compareLatvian(a.sport, b.sport) || compareTeamOrder(a, b))
    .map(({ id, name, sport }) => ({ id, name, sport }));
}

/** Team options under their sport's name ("Futbols", "Futzāls"), keeping the option order. With teams of one sport
 *  only, a single group: the filter then shows no sport heading, as before. */
export function groupTeamOptionsBySport<T extends { sport: string }>(options: readonly T[]): { sport: string; options: T[] }[] {
  const groups: { sport: string; options: T[] }[] = [];
  for (const option of options) {
    const group = groups.find((candidate) => candidate.sport === option.sport);
    if (group) group.options.push(option);
    else groups.push({ sport: option.sport, options: [option] });
  }
  return groups;
}

/** Every distinct category that has an article, in Latvian label order. */
export function newsCategoryOptions(articles: readonly FilterableArticle[]): ArticleCategory[] {
  return [...new Set(articles.map((article) => article.category))].sort(compareLatvian);
}

export const parseNewsTeamParam = parseIdParam;

export function filterArticles<T extends FilterableArticle>(articles: readonly T[], teamId: number | null, category: ArticleCategory | null): T[] {
  return articles.filter((article) => (teamId === null || article.teams.some((team) => team.id === teamId)) && (category === null || article.category === category));
}
