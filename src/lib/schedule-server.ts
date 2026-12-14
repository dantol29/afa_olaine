import "server-only";

import type { ScheduleCardEntry, ScheduleCardGame } from "@/components/games-tabs";
import { eventPath } from "@/lib/event-path";
import { CLUB_CREST, getClubSchedule, type ClubEvent, type ClubGame } from "@/lib/games-server";
import { clubDisplay, FRIENDLY_LEAGUE, MONTHS } from "@/lib/games";
import { getLogoBorderStripe } from "@/lib/logo-color";
import { hasEventEnded, hasGameStarted, isGamePlayed } from "@/lib/rules/time";
import { buildSchedule, calendarYearRange, gamesMonth, monthIndex, monthsOfTeam, parseScheduleTeamParam, scheduleTeamOptions, type ScheduleEvent, type ScheduleFilterTeam } from "@/lib/schedule";

// The cards of /speles, /kalendars and the homepage block, built from the shown games and the events. "Upcoming or
// past" is decided here for the moment of the request, by Riga time (plan §6, required change 11): a game is a result
// from the minute it starts (a postponed one never: it has not been played); an event is past once its end has come,
// not from the morning of its day.

/** A friendly game's card names no championship (plan §7). */
export { FRIENDLY_LEAGUE };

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
    homePenalties: game.homePenalties,
    awayPenalties: game.awayPenalties,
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
    address: event.venue.address?.trim() || null,
    teams: event.teams,
    href: eventPath(event.id, event.title),
    isPast: hasEventEnded(event, now),
  };
}

/** Shown games (with their card stripes) and events, merged chronologically, and the club's teams for the filter.
 *  `keep` limits what gets a card; without it, everything. */
export async function getScheduleCards(now: Date, keep: { game?: (game: ClubGame) => boolean; event?: (event: ClubEvent) => boolean } = {}): Promise<{ entries: ScheduleCardEntry[]; teams: ScheduleFilterTeam[] }> {
  const schedule = await getClubSchedule();
  const games = await Promise.all(schedule.games.filter(keep.game ?? (() => true)).map((game) => gameCard(game, now)));
  const events = schedule.events.filter(keep.event ?? (() => true)).map((event) => eventCard(event, now));
  return { entries: buildSchedule(games, events), teams: schedule.teams };
}

/** /speles: every upcoming game, and the past games of the shown month's year only (events are not listed there). */
export async function getGamesPageCards(now: Date, teamParam: string | null, monthParam: string | null) {
  const schedule = await getClubSchedule();
  const played = (game: ClubGame) => isGamePlayed(game, now);
  const months = monthIndex(schedule.games);
  const teamId = parseScheduleTeamParam(teamParam, schedule.teams);
  const hasUpcoming = schedule.games.some((game) => !played(game) && (teamId === null || game.teams.some((team) => team.id === teamId)));
  const month = gamesMonth(monthParam, hasUpcoming, monthsOfTeam(months, teamId));
  const year = month ? Number(month.slice(0, 4)) : null;
  const { entries, teams } = await getScheduleCards(now, {
    game: (game) => !played(game) || Number(game.date.slice(0, 4)) === year,
    event: () => false,
  });
  return { entries, teams, teamOptions: scheduleTeamOptions(schedule.games, teams), months, year };
}

/** /kalendars: the games and events of the shown month's year; the filter still lists every team with any of them. */
export async function getCalendarCards(now: Date, year: number) {
  const schedule = await getClubSchedule();
  const { from, to } = calendarYearRange(year);
  const { entries, teams } = await getScheduleCards(now, {
    game: (game) => game.date >= from && game.date <= to,
    event: (event) => event.date <= to && (event.endDate ?? event.date) >= from,
  });
  // An event without teams is for everyone, so its month counts for every team.
  const months = monthIndex([...schedule.games, ...schedule.events.map((event) => ({ date: event.date, endDate: event.endDate, teams: event.teams.length > 0 ? event.teams : teams }))]);
  return { entries, teams, teamOptions: scheduleTeamOptions([...schedule.games, ...schedule.events], teams), months };
}
