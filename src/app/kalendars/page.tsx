import { pageMetadata } from "@/lib/page-metadata";

import { InnerPageHero } from "@/components/inner-page-hero";
import { SiteEnding } from "@/components/site-ending";
import { SiteHeader } from "@/components/site-header";
import { PublicCalendar } from "@/components/public-calendar";
import { toDateKey } from "@/lib/calendar";
import { CALENDAR_DATE_PARAM } from "@/lib/schedule";
import { getEventBorderStripe, getScheduleCards } from "@/lib/schedule-server";
import { getSiteUrl } from "@/lib/site-url";
import { TEAM_FILTER_PARAM, firstSearchParam, type SearchParamValue } from "@/lib/url-state";

export const dynamic = "force-dynamic";

export const metadata = pageMetadata({
  title: "AFA Olaine kalendārs | Spēles un pasākumi",
  description: "Apskati AFA Olaine spēles un pasākumus. Izvēlies komandu un datumu.",
  path: "/kalendars",
});

export default async function CalendarPage({ searchParams }: { searchParams: Promise<Record<string, SearchParamValue>> }) {
  const params = await searchParams;
  const now = new Date();
  const [{ entries, teams }, eventBorderStripe] = await Promise.all([getScheduleCards(now), getEventBorderStripe()]);

  return (
    <main className="min-h-screen bg-[#050505] text-white">
      <SiteHeader />
      <InnerPageHero title="Kalendārs" id="calendar-page-title" />
      <PublicCalendar
        entries={entries}
        teams={teams}
        eventBorderStripe={eventBorderStripe}
        todayKey={toDateKey(now)}
        initialTeam={firstSearchParam(params[TEAM_FILTER_PARAM]) ?? null}
        initialDate={firstSearchParam(params[CALENDAR_DATE_PARAM]) ?? null}
        siteUrl={getSiteUrl()}
      />
      <SiteEnding />
    </main>
  );
}
