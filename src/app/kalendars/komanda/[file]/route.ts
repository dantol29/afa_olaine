import { eq } from "drizzle-orm";
import { NextResponse } from "next/server";

import { db } from "@/db/client";
import { teams } from "@/db/schema";
import { getScheduleForRange } from "@/lib/calendar";
import { buildIcal } from "@/lib/ical";
import { getSiteUrl } from "@/lib/site-url";
import { TEAM_CALENDAR_FILE } from "@/lib/team-calendar";
import { venueLocationText } from "@/lib/venue";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Past items stay for a month, so a calendar app keeps the recent ones it already shows… */
const PAST_DAYS = 30;
/** …and the feed reaches a year ahead. */
const FUTURE_DAYS = 365;
/** Calendar apps poll on their own schedule; a short shared cache keeps many parents' phones off the database. */
const CACHE_SECONDS = 900;
const MS_PER_DAY = 24 * 60 * 60 * 1000;

/** `/kalendars/komanda/<team id>.ics`: the team's games and events as a calendar feed. Only what the public site
 *  already shows: no notes, scores or players. A game is the team's when either side is an entry linked to it (a game
 *  between two of our entries is in each of their teams' feeds, once); an event, when it lists the team or no team at
 *  all. Cancelled games are not in it; a postponed one is, marked. An inactive team keeps its feed: subscriptions go on
 *  working. */
export async function GET(_request: Request, { params }: { params: Promise<{ file: string }> }) {
  const match = TEAM_CALENDAR_FILE.exec((await params).file);
  const teamId = match ? Number(match[1]) : NaN;
  if (!Number.isSafeInteger(teamId)) return new NextResponse("Not found", { status: 404 });

  try {
    const [team] = await db.select({ name: teams.name }).from(teams).where(eq(teams.id, teamId));
    if (!team) return new NextResponse("Not found", { status: 404 });

    const now = new Date();
    const schedule = await getScheduleForRange(new Date(now.getTime() - PAST_DAYS * MS_PER_DAY), new Date(now.getTime() + FUTURE_DAYS * MS_PER_DAY));
    const siteUrl = getSiteUrl();

    const body = buildIcal({
      name: `AFA Olaine ${team.name}`,
      domain: new URL(siteUrl).hostname,
      now,
      items: schedule
        // By the team's id, not its name: the football and the futsal U15 are two teams. An event without teams is for
        // everyone, so it is in every team's feed.
        .filter((item) => item.teamIds.includes(teamId) || (item.eventType === "other" && item.teamIds.length === 0))
        .map((item) => ({ uid: item.uid, title: item.title, location: venueLocationText(item.location, item.venueAddress), start: item.start, end: item.end, isPostponed: item.isPostponed })),
    });
    return new NextResponse(body, {
      headers: {
        "Content-Type": "text/calendar; charset=utf-8",
        "Content-Disposition": `inline; filename="afa-olaine-${teamId}.ics"`,
        "Cache-Control": `public, max-age=${CACHE_SECONDS}, s-maxage=${CACHE_SECONDS}`,
      },
    });
  } catch (error) {
    console.error("Team calendar failed", error);
    return new NextResponse("Unable to load calendar", { status: 503 });
  }
}
