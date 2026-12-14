import type { PagePhoto } from "@/lib/club-page-media";
import { staffProfilePath } from "@/lib/club-paths";
import { yearUnlessCurrent } from "@/lib/date-display";

export type ArticleCategory =
  | "Klubs"
  | "Komandas"
  | "Spēles"
  | "Treniņi"
  | "Pasākumi";

/** `sort` is the admin display order; team filters are grouped by `sport`, as two sports may have teams of the same name. */
export type ArticleTeam = { id: number; name: string; sort: number; sport: string; isActive: boolean };

/** An article as the lists carry it. Their data goes to the browser whole, so it has no text. */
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
  /** The author fields (publicAuthor) are all absent when the club signs: no author, or a hidden one. */
  authorName?: string;
  /** The author's main role; none when the author has no positions. */
  authorPosition?: string;
  /** The author's public profile. */
  authorPath?: string;
};

/** An article with its text and gallery, for its own page. `body` is rich text HTML, sanitised again when rendered. */
export type ArticlePage = Article & { body: string; gallery: PagePhoto[] };

/** Who signs an article without an author to show. */
export const CLUB_AUTHOR = "AFA Olaine";

/** What the public site may say about an article's author. A hidden person is left out here, where the public object
 *  is built, so neither the name nor the role reaches the page's data. */
export function publicAuthor(
  author: { id: number; name: string; isVisible: boolean } | null,
  position: string | undefined,
): Pick<Article, "authorName" | "authorPosition" | "authorPath"> {
  if (!author?.isVisible) return {};
  return { authorName: author.name, authorPosition: position, authorPath: staffProfilePath(author.id) };
}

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
