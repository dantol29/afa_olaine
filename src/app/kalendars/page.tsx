import { pageMetadata } from "@/lib/page-metadata";

import { InnerPageHero } from "@/components/inner-page-hero";
import { SiteEnding } from "@/components/site-ending";
import { SiteHeader } from "@/components/site-header";
import { PublicCalendar } from "@/components/public-calendar";
import { toDateKey } from "@/lib/calendar";
import { TRAINING_DATE_PARAM, TRAINING_TEAM_PARAM } from "@/lib/training-filters";

import { getScheduleCardEntries, getEventBorderStripe } from "@/lib/schedule-server";
import { firstSearchParam, type SearchParamValue } from "@/lib/url-state";

export const dynamic = "force-dynamic";

export const metadata = pageMetadata({
  title: "AFA Olaine kalendārs | Spēles un pasākumi",
  description: "Apskati AFA Olaine spēles un pasākumus. Izvēlies komandu un datumu.",
  path: "/kalendars",
});

export default async function CalendarPage({ searchParams }: { searchParams: Promise<Record<string, SearchParamValue>> }) {
  const params = await searchParams;
  const [entries, eventBorderStripe] = await Promise.all([getScheduleCardEntries(), getEventBorderStripe()]);

  return (
    <main className="min-h-screen bg-[#050505] text-white">
      <SiteHeader />
      <InnerPageHero title="Kalendārs" id="calendar-page-title" />
      <PublicCalendar
        entries={entries}
        eventBorderStripe={eventBorderStripe}
        todayKey={toDateKey(new Date())}
        initialTeam={firstSearchParam(params[TRAINING_TEAM_PARAM]) ?? null}
        initialDate={firstSearchParam(params[TRAINING_DATE_PARAM]) ?? null}
      />
      <SiteEnding />
    </main>
  );
}
