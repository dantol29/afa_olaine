import { pageMetadata } from "@/lib/page-metadata";

import { InnerPageHero } from "@/components/inner-page-hero";
import { SiteEnding } from "@/components/site-ending";
import { SiteHeader } from "@/components/site-header";
import { PublicCalendar } from "@/components/public-calendar";
import { toDateKey } from "@/lib/calendar";
import { CALENDAR_DATE_PARAM, CALENDAR_MONTH_PARAM, calendarMonthKey } from "@/lib/schedule";
import { getCalendarCards, getEventBorderStripe } from "@/lib/schedule-server";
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
  const todayKey = toDateKey(now);
  const initialDate = firstSearchParam(params[CALENDAR_DATE_PARAM]) ?? null;
  const initialMonth = firstSearchParam(params[CALENDAR_MONTH_PARAM]) ?? null;
  const year = Number(calendarMonthKey(initialDate, initialMonth, todayKey).slice(0, 4));
  const [{ entries, teams, teamOptions, years }, eventBorderStripe] = await Promise.all([getCalendarCards(now, year), getEventBorderStripe()]);

  return (
    <main className="min-h-screen bg-[#050505] text-white">
      <SiteHeader />
      <InnerPageHero title="Kalendārs" id="calendar-page-title" />
      <PublicCalendar
        entries={entries}
        teams={teams}
        teamOptions={teamOptions}
        year={year}
        years={years}
        eventBorderStripe={eventBorderStripe}
        todayKey={todayKey}
        initialTeam={firstSearchParam(params[TEAM_FILTER_PARAM]) ?? null}
        initialDate={initialDate}
        initialMonth={initialMonth}
        siteUrl={getSiteUrl()}
      />
      <SiteEnding />
    </main>
  );
}
