import type { Metadata } from "next";
import { NewsCards } from "@/components/news-grid";
import { Suspense } from "react";

import { LeagueStandingsSection } from "@/components/league-standings-section";
import { SiteHero } from "@/components/site-hero";
import { SiteEnding } from "@/components/site-ending";
import { SponsorsTicker } from "@/components/sponsors-ticker";
import { TeamSection } from "@/components/team-section";
import { AfaOlaineTvSection } from "@/components/afa-olaine-tv-section";
import { TiktokVideosRail } from "@/components/tiktok-videos-rail";
import { getArticles } from "@/lib/jaunumi-server";
import { UpcomingGamesSection } from "@/components/upcoming-games-section";
import { StructuredData } from "@/components/structured-data";
import { getHomepagePhoto } from "@/lib/site-settings";
import { getSiteUrl } from "@/lib/site-url";

// Dates of the current year are shown without it, so a page kept from the old year is rebuilt within an hour of
// New Year even if nothing is saved in the admin.
export const revalidate = 3600;

export const metadata: Metadata = {
  alternates: { canonical: "/", types: { "application/rss+xml": "/feed.xml" } },
};

export default async function HomePage() {
  const [articles, heroPhoto] = await Promise.all([getArticles(3), getHomepagePhoto()]);

  return (
    <main className="min-h-screen bg-[#050505]">
      <StructuredData data={{
        "@context": "https://schema.org",
        "@type": "WebSite",
        "@id": `${getSiteUrl()}/#website`,
        name: "AFA Olaine",
        url: getSiteUrl(),
        inLanguage: "lv-LV",
        publisher: { "@id": `${getSiteUrl()}/#organization` },
      }} />
      <SiteHero photoUrl={heroPhoto} />
      {articles.length > 0 && (
        <section id="jaunumi" aria-labelledby="home-news-title" className="mx-auto w-[calc(100%-3rem)] max-w-[1500px] py-12 text-white md:w-[calc(100%-10rem)] md:py-16">
          <h2 id="home-news-title" className="mb-7 font-heading text-4xl font-semibold uppercase leading-none md:text-5xl">Jaunumi</h2>
          <NewsCards articles={articles} headingLevel="h3" />
        </section>
      )}
      <SponsorsTicker />
      <div className="relative z-0">
        <Suspense fallback={<div aria-label="Ielādē spēles" className="min-h-[1360px] md:min-h-[980px] xl:min-h-[680px]" />}>
          <UpcomingGamesSection />
        </Suspense>
      </div>
      <Suspense fallback={<div aria-label="Ielādē līgas tabulu" className="min-h-[420px]" />}>
        <LeagueStandingsSection />
      </Suspense>
      <Suspense fallback={<div aria-label="Ielādē komandu" className="min-h-[640px]" />}>
        <TeamSection />
      </Suspense>
      <Suspense fallback={<div aria-label="Ielādē video" className="min-h-[480px]" />}>
        <AfaOlaineTvSection />
      </Suspense>
      <TiktokVideosRail />
      <Suspense fallback={<div aria-label="Ielādē kājeni" className="min-h-[480px]" />}>
        <SiteEnding />
      </Suspense>
    </main>
  );
}
