import "server-only";

import type { ScheduleCardEntry, ScheduleCardGame } from "@/components/games-tabs";
import { eventPath } from "@/lib/event-path";
import { CLUB_CREST, getClubSchedule, type ClubEvent, type ClubGame } from "@/lib/games-server";
import { clubDisplay, MONTHS } from "@/lib/games";
import { getLogoBorderStripe } from "@/lib/logo-color";
import { hasEventEnded, hasGameStarted, isGamePlayed } from "@/lib/rules/time";
import { buildSchedule, type ScheduleEvent, type ScheduleFilterTeam } from "@/lib/schedule";

// The cards of /speles, /kalendars and the homepage block, built from the shown games and the events. "Upcoming or
// past" is decided here for the moment of the request, by Riga time (plan §6, required change 11): a game is a result
// from the minute it starts (a postponed one never: it has not been played); an event is past once its end has come,
// not from the morning of its day.

/** A friendly game's card names no championship (plan §7). */
export const FRIENDLY_LEAGUE = "Draudzības spēle";

const WEEKDAY_ABBR: Record<string, string> = {
  pirmdiena: "PIRMD.",
  otrdiena: "OTRD.",
  trešdiena: "TREŠD.",
  ceturtdiena: "CETURTD.",
  piektdiena: "PIEKTD.",
  sestdiena: "SESTD.",
  svētdiena: "SVĒTD.",
};

function weekdayAbbrFor(dateKey: string): string {
  const [year, month, day] = dateKey.split("-").map(Number);
  const noonUtc = new Date(Date.UTC(year, month - 1, day, 12));
  const weekday = new Intl.DateTimeFormat("lv-LV", {
    timeZone: "Europe/Riga",
    weekday: "long",
  })
    .format(noonUtc)
    .toLowerCase();
  return WEEKDAY_ABBR[weekday] ?? "";
}

function dateParts(dateKey: string) {
  const [year, month, day] = dateKey.split("-").map(Number);
  return { day: String(day).padStart(2, "0"), month: MONTHS[month - 1] ?? "", year: String(year) };
}

/** The stripe that game cards draw for AFA Olaine's crest, used on both edges of every event card. */
export async function getEventBorderStripe(): Promise<string> {
  return getLogoBorderStripe(CLUB_CREST);
}

async function gameCard(game: ClubGame, now: Date): Promise<ScheduleCardGame> {
  const friendly = !game.championship || game.championship.isFriendly;
  const [homeBorderStripe, awayBorderStripe] = await Promise.all([
    getLogoBorderStripe(game.home.logo ?? undefined),
    getLogoBorderStripe(game.away.logo ?? undefined),
  ]);
  return {
    id: game.id,
    ...dateParts(game.date),
    weekday: weekdayAbbrFor(game.date),
    time: game.startTime,
    league: friendly ? FRIENDLY_LEAGUE : game.championship?.name ?? FRIENDLY_LEAGUE,
    leagueLogoUrl: friendly ? null : game.championship?.logoUrl ?? null,
    home: clubDisplay(game.home.name, game.home.logo),
    away: clubDisplay(game.away.name, game.away.logo),
    venue: game.venue.name,
    venueAddress: game.venue.address,
    teams: game.teams,
    isMainTeam: game.isMainTeam,
    rawDate: game.date,
    isPast: isGamePlayed(game, now),
    isPostponed: game.status === "postponed",
    isOverdue: game.status === "postponed" && hasGameStarted(game, now),
    homeScore: game.homeScore,
    awayScore: game.awayScore,
    isTechnical: game.status === "technical",
    homeBorderStripe,
    awayBorderStripe,
  };
}

function eventCard(event: ClubEvent, now: Date): ScheduleEvent {
  return {
    id: event.id,
    title: event.title,
    ...dateParts(event.date),
    rawDate: event.date,
    rawEndDate: event.endDate,
    startTime: event.startTime,
    endTime: event.endTime,
    location: event.venue.name,
    teams: event.teams,
    href: eventPath(event.id, event.title),
    isPast: hasEventEnded(event, now),
  };
}

/** Every shown game (with its card stripes) and event, merged chronologically, and the club's teams for the filter. */
export async function getScheduleCards(now: Date): Promise<{ entries: ScheduleCardEntry[]; teams: ScheduleFilterTeam[] }> {
  const schedule = await getClubSchedule();
  const games = await Promise.all(schedule.games.map((game) => gameCard(game, now)));
  return { entries: buildSchedule(games, schedule.events.map((event) => eventCard(event, now))), teams: schedule.teams };
}
