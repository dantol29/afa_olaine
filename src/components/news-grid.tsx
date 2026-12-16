"use client";

import Image from "next/image";
import { AppLink as Link } from "@/components/app-link";
import { useState } from "react";

import type { Article, ArticleCategory } from "@/lib/jaunumi";
import { Select, SelectContent, SelectGroup, SelectGroupLabel, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { NEWS_PHOTO_POSITION_CLASS } from "@/lib/news-photo";
import { NEWS_CATEGORY_PARAM, categoryCode, filterArticles, groupTeamOptionsBySport, newsCategoryOptions, newsTeamOptions, parseCategoryParam, parseNewsTeamParam } from "@/lib/news-filters";
import { TEAM_FILTER_PARAM, replaceSearchParam } from "@/lib/url-state";
import { useUrlParam } from "@/lib/use-url-param";

const fallbackImages: Record<ArticleCategory, string> = {
  Klubs: "/hero-team.png",
  Komandas: "/hero-team.png",
  Spēles: "/match-stadium.jpg",
  Treniņi: "/info-akademija.jpg",
  Pasākumi: "/hero-team.png",
};

function NewsImage({ article }: { article: Article }) {
  const [src, setSrc] = useState(article.image || fallbackImages[article.category]);

  return (
    <Image
      src={src}
      alt={article.title}
      fill
      sizes="(min-width: 1280px) 33vw, (min-width: 768px) 50vw, 100vw"
      className={`object-cover ${NEWS_PHOTO_POSITION_CLASS} transition-transform duration-300 ease-out motion-reduce:transition-none group-hover:scale-[1.03] motion-reduce:group-hover:scale-100`}
      onError={() => setSrc(fallbackImages[article.category])}
    />
  );
}

export function NewsCards({ articles, headingLevel = "h2" }: { articles: Article[]; headingLevel?: "h2" | "h3" }) {
  const Heading = headingLevel;
  return (
    <div className="site-panel-enter grid gap-6 md:grid-cols-2 xl:grid-cols-3 xl:gap-x-7 xl:gap-y-10">
      {articles.map((article) => (
        <Link key={article.slug} href={article.path} className="group block min-w-0 bg-surface text-white outline-offset-4 focus-visible:outline-2 focus-visible:outline-brand">
          <article className="h-full">
            <div className="relative aspect-video overflow-hidden bg-surface">
              <NewsImage article={article} />
              <span aria-hidden="true" className="absolute bottom-0 left-0 z-10 h-6 w-12 bg-surface"><span className="absolute right-0 top-0 h-3 w-6 bg-brand" /><span className="absolute bottom-0 left-0 h-3 w-6 bg-page" /></span>
            </div>
            <div className="relative min-h-[132px] px-4 pb-5 pt-4 sm:min-h-[146px] sm:px-5">
              <p className="flex flex-wrap gap-x-2 font-sans text-sm leading-5"><span className="font-semibold text-brand">{article.category}</span><time dateTime={article.dateKey} className="text-white/60">{article.date}</time></p>
              <Heading className="mt-3 line-clamp-3 pt-[0.12em] font-heading text-display-24 font-semibold uppercase leading-[1.12] sm:text-display-30">{article.title}</Heading>
            </div>
          </article>
        </Link>
      ))}
    </div>
  );
}

type FilterOption = { value: string; label: string };
/** Options under a heading; the heading is left out when there is only one group. */
type FilterGroup = { label: string; options: FilterOption[] };

const OPTION_CLASS = "min-h-10 rounded-none font-heading text-display-18 uppercase data-highlighted:bg-white data-highlighted:text-on-brand data-selected:text-brand [&_svg]:text-brand";

function FilterOptions({ options }: { options: FilterOption[] }) {
  return options.map((option) => (
    <SelectItem key={option.value} value={option.value} className={OPTION_CLASS}>
      {option.label}
    </SelectItem>
  ));
}

function Filter({ label, value, groups, onChange }: { label: string; value: string; groups: FilterGroup[]; onChange: (value: string) => void }) {
  const selectedValue = value || "__all__";
  const options = groups.flatMap((group) => group.options);

  return (
    <div className="min-w-0">
      <Select<string> value={selectedValue} onValueChange={(nextValue) => onChange(nextValue === "__all__" ? "" : nextValue ?? "")}>
        <SelectTrigger
          aria-label={label}
          className={`min-h-control-xl w-full rounded-none px-4 py-3 font-heading text-display-18 font-semibold uppercase leading-none sm:w-auto sm:px-7 sm:text-display-20 ${value ? "border border-white bg-white text-on-brand hover:bg-white" : "border border-white/40 bg-page text-white hover:border-white hover:bg-page"} focus-visible:ring-2 focus-visible:ring-brand`}
        >
          <SelectValue>{(current: string) => options.find((option) => option.value === current)?.label ?? label}</SelectValue>
        </SelectTrigger>
        <SelectContent sideOffset={4} className="rounded-none border border-white/40 bg-field p-1 text-white shadow-xl">
          <SelectItem value="__all__" className={OPTION_CLASS}>
            {label}
          </SelectItem>
          {groups.length > 1
            ? groups.map((group) => (
                <SelectGroup key={group.label}>
                  <SelectGroupLabel className="font-heading text-display-14 text-white/60 opacity-100">{group.label}</SelectGroupLabel>
                  <FilterOptions options={group.options} />
                </SelectGroup>
              ))
            : <FilterOptions options={options} />}
        </SelectContent>
      </Select>
    </div>
  );
}

export function NewsGrid({ articles, initialTeam, initialCategory }: { articles: Article[]; initialTeam: string | null; initialCategory: string | null }) {
  const teamOptions = newsTeamOptions(articles);
  const categoryOptions = newsCategoryOptions(articles);
  const teamId = parseNewsTeamParam(useUrlParam(TEAM_FILTER_PARAM, initialTeam), teamOptions);
  const category = parseCategoryParam(useUrlParam(NEWS_CATEGORY_PARAM, initialCategory), categoryOptions);
  const visibleArticles = filterArticles(articles, teamId, category);

  return (
    <section aria-label="Jaunumu saraksts" className="bg-page pb-16 pt-6 text-white sm:pt-8 xl:pb-24">
      <div className="mx-auto w-[calc(100%-3rem)] max-w-[1500px] md:w-[calc(100%-10rem)]">
        <div className="mb-8 grid grid-cols-2 gap-2 sm:mb-10 sm:flex sm:gap-3">
          <Filter
            label="Komanda"
            value={teamId === null ? "" : String(teamId)}
            groups={groupTeamOptionsBySport(teamOptions).map((group) => ({
              label: group.sport,
              options: group.options.map((team) => ({ value: String(team.id), label: team.name })),
            }))}
            onChange={(value) => replaceSearchParam(TEAM_FILTER_PARAM, value || null)}
          />
          <Filter
            label="Kategorija"
            value={category === null ? "" : categoryCode(category)}
            groups={[{ label: "Kategorija", options: categoryOptions.map((option) => ({ value: categoryCode(option), label: option })) }]}
            onChange={(value) => replaceSearchParam(NEWS_CATEGORY_PARAM, value || null)}
          />
        </div>

        {visibleArticles.length > 0 ? (
          <NewsCards key={`${teamId}:${category}`} articles={visibleArticles} />
        ) : (
          <p className="py-14 text-base text-white/70">Šiem filtriem jaunumu nav.</p>
        )}
      </div>
    </section>
  );
}
