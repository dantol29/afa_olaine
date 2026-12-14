import type { PagePhoto } from "@/lib/club-page-media";
import { yearUnlessCurrent } from "@/lib/date-display";

export type ArticleCategory =
  | "Klubs"
  | "Komandas"
  | "Spēles"
  | "Treniņi"
  | "Pasākumi";

/** `sort` is the admin display order; team filters are grouped by `sport`, as two sports may have teams of the same name. */
export type ArticleTeam = { id: number; name: string; sort: number; sport: string; isActive: boolean };

export type Article = {
  id: number;
  slug: string;
  /** The article's page, /jaunumi/<slug>-<id>. */
  path: string;
  title: string;
  excerpt: string;
  date: string;
  dateKey: string;
  category: ArticleCategory;
  /** Empty for a club-wide article. */
  teams: ArticleTeam[];
  /** The cover photo's address. */
  image: string;
  authorName?: string;
  /** The author's main role; none when the author has no positions. */
  authorPosition?: string;
  /** The author's public profile; none for a hidden person, whose name is shown without a link. */
  authorPath?: string;
  /** Rich text HTML; sanitised again when rendered. */
  body: string;
};

/** An article with its gallery, for its own page. */
export type ArticlePage = Article & { gallery: PagePhoto[] };

/** Formats a "YYYY-MM-DD" date into the Latvian display style used
 *  throughout the jaunumi pages, e.g. "5. sept. 2026". */
export function formatArticleDate(dateKey: string): string {
  const [year, month, day] = dateKey.split("-").map(Number);
  const noonUtc = new Date(Date.UTC(year, month - 1, day, 12));
  const monthLabel = new Intl.DateTimeFormat("lv-LV", {
    timeZone: "Europe/Riga",
    month: "short",
  }).format(noonUtc);
  const shownYear = yearUnlessCurrent(year);
  return shownYear ? `${day}. ${monthLabel} ${shownYear}` : `${day}. ${monthLabel}`;
}
