import "server-only";
import { cache } from "react";

import { db } from "@/db/client";
import {
  championships as championshipsTable,
  entries as entriesTable,
  entryTeams as entryTeamsTable,
  events as eventsTable,
  eventTeams as eventTeamsTable,
  games as gamesTable,
  opponents as opponentsTable,
  sports as sportsTable,
  teams as teamsTable,
  venues as venuesTable,
} from "@/db/schema";
import { compareLatvian, compareTeamOrder } from "@/lib/ordering";
import { loadPhotoUrls } from "@/lib/public-team-data";
import { HOME_SPORT_KEY } from "@/lib/rules/home-championship";
import type { ScheduleFilterTeam } from "@/lib/schedule";
import { isGameShown } from "@/lib/rules/time";

// Games and events as the public pages and calendars read them (plan §5.3, §6):
// - a side of a game is one of our entries (shown with the club crest) or an opponent (its own logo, when there is one);
// - a game belongs to every team linked to either of our entries, so a game between two of our entries is one game
//   that each of their teams sees; a game of an entry without linked teams belongs to no team and shows only in the
//   general lists;
// - cancelled games are not shown anywhere; a postponed one is shown, marked, with the date it has (rules/time);
// - "upcoming or played" is not decided here: it depends on the moment of the request (rules/time), and these rows are
//   cached for the length of a render.

/** Our side of every game card is drawn with the club crest (plan §7). */
export const CLUB_CREST = "/hero-logo.png";

type Game = typeof gamesTable.$inferSelect;
type Championship = typeof championshipsTable.$inferSelect;

/** A team as the filters and calendars know it: its sport tells apart teams with the same name. */
export type ClubTeam = ScheduleFilterTeam;

export type ClubVenue = { id: number; name: string; address: string | null };

export type GameSide = { name: string; logo: string | null; isOurs: boolean };

export type ClubGame = Pick<Game, "id" | "date" | "startTime" | "endTime" | "status" | "homeScore" | "awayScore" | "homePenalties" | "awayPenalties" | "periods" | "periodMinutes"> & {
  home: GameSide;
  away: GameSide;
  venue: ClubVenue;
  championship: (Pick<Championship, "id" | "name" | "isFriendly" | "periods" | "periodMinutes"> & { logoUrl: string | null }) | null;
  /** Teams of both our entries, each once, in the club's team order. */
  teams: ClubTeam[];
  /** A game of the main football team: the homepage shows its next one first. */
  isMainTeam: boolean;
};

export type ClubEvent = {
  id: number;
  title: string;
  date: string;
  startTime: string;
  endDate: string | null;
  endTime: string;
  venue: ClubVenue;
  teams: ClubTeam[];
};

export type ClubSchedule = {
  games: ClubGame[];
  events: ClubEvent[];
  /** Every team of the club, active or not: the filters list the active ones and accept any of them. */
  teams: ClubTeam[];
};

/** By sport name, then in the admin's team order inside a sport. */
export function compareClubTeams(a: ClubTeam, b: ClubTeam): number {
  return compareLatvian(a.sport, b.sport) || compareTeamOrder(a, b);
}

function byDateAndStart(a: { date: string; startTime: string; id: number }, b: { date: string; startTime: string; id: number }): number {
  return a.date.localeCompare(b.date) || a.startTime.localeCompare(b.startTime) || a.id - b.id;
}

/** Every shown game and every event with their teams, venues and championships, plus the club's teams. A few whole-table
 *  reads joined in memory: the club has hundreds of rows, not millions. The admin's private notes are not read. */
export async function loadClubSchedule(): Promise<ClubSchedule> {
  const [gameRows, eventRows, eventTeamRows, entryRows, entryTeamRows, championshipRows, sportRows, teamRows, opponentRows, venueRows] = await Promise.all([
    db.select({
      id: gamesTable.id,
      homeEntryId: gamesTable.homeEntryId,
      homeOpponentId: gamesTable.homeOpponentId,
      awayEntryId: gamesTable.awayEntryId,
      awayOpponentId: gamesTable.awayOpponentId,
      venueId: gamesTable.venueId,
      date: gamesTable.date,
      startTime: gamesTable.startTime,
      endTime: gamesTable.endTime,
      status: gamesTable.status,
      homeScore: gamesTable.homeScore,
      awayScore: gamesTable.awayScore,
      homePenalties: gamesTable.homePenalties,
      awayPenalties: gamesTable.awayPenalties,
      periods: gamesTable.periods,
      periodMinutes: gamesTable.periodMinutes,
    }).from(gamesTable),
    db.select({
      id: eventsTable.id,
      title: eventsTable.title,
      date: eventsTable.date,
      startTime: eventsTable.startTime,
      endDate: eventsTable.endDate,
      endTime: eventsTable.endTime,
      venueId: eventsTable.venueId,
    }).from(eventsTable),
    db.select().from(eventTeamsTable),
    db.select({ id: entriesTable.id, championshipId: entriesTable.championshipId, name: entriesTable.name }).from(entriesTable),
    db.select().from(entryTeamsTable),
    db.select().from(championshipsTable),
    db.select({ id: sportsTable.id, key: sportsTable.key, name: sportsTable.name, mainTeamId: sportsTable.mainTeamId }).from(sportsTable),
    db.select({ id: teamsTable.id, name: teamsTable.name, sort: teamsTable.sort, sportId: teamsTable.sportId, isActive: teamsTable.isActive }).from(teamsTable),
    db.select({ id: opponentsTable.id, name: opponentsTable.name, logoPhotoId: opponentsTable.logoPhotoId }).from(opponentsTable),
    db.select({ id: venuesTable.id, name: venuesTable.name, address: venuesTable.address }).from(venuesTable),
  ]);

  const sportsById = new Map(sportRows.map((sport) => [sport.id, sport]));
  const clubTeams: ClubTeam[] = teamRows
    .map((team) => ({ id: team.id, name: team.name, sort: team.sort, sport: sportsById.get(team.sportId)?.name ?? "", isActive: team.isActive }))
    .sort(compareClubTeams);
  const teamsById = new Map(clubTeams.map((team) => [team.id, team]));
  const teamsOf = (teamIds: Iterable<number>): ClubTeam[] =>
    [...new Set(teamIds)].flatMap((id) => teamsById.get(id) ?? []).sort(compareClubTeams);

  const teamIdsByEntry = new Map<number, number[]>();
  for (const link of entryTeamRows) teamIdsByEntry.set(link.entryId, [...(teamIdsByEntry.get(link.entryId) ?? []), link.teamId]);
  const teamIdsByEvent = new Map<number, number[]>();
  for (const link of eventTeamRows) teamIdsByEvent.set(link.eventId, [...(teamIdsByEvent.get(link.eventId) ?? []), link.teamId]);

  const entriesById = new Map(entryRows.map((entry) => [entry.id, entry]));
  const championshipsById = new Map(championshipRows.map((championship) => [championship.id, championship]));
  const opponentsById = new Map(opponentRows.map((opponent) => [opponent.id, opponent]));
  const venuesById = new Map(venueRows.map((venue) => [venue.id, venue]));
  const mainFootballTeamId = sportRows.find((sport) => sport.key === HOME_SPORT_KEY)?.mainTeamId ?? null;

  const shownGames = gameRows.filter(isGameShown);
  const photoUrls = await loadPhotoUrls([
    ...shownGames.flatMap((game) => [game.homeOpponentId, game.awayOpponentId]).map((id) => (id === null ? null : opponentsById.get(id)?.logoPhotoId ?? null)),
    ...championshipRows.map((championship) => championship.logoPhotoId),
  ]);
  const photoUrl = (id: number | null) => (id === null ? null : photoUrls.get(id) ?? null);

  function venueOf(id: number): ClubVenue {
    const venue = venuesById.get(id);
    return { id, name: venue?.name ?? "", address: venue?.address?.trim() || null };
  }

  function sideOf(entryId: number | null, opponentId: number | null): GameSide {
    if (entryId !== null) return { name: entriesById.get(entryId)?.name ?? "", logo: CLUB_CREST, isOurs: true };
    const opponent = opponentId === null ? undefined : opponentsById.get(opponentId);
    return { name: opponent?.name ?? "", logo: photoUrl(opponent?.logoPhotoId ?? null), isOurs: false };
  }

  const games: ClubGame[] = shownGames.sort(byDateAndStart).map((game) => {
    const ourEntryIds = [game.homeEntryId, game.awayEntryId].filter((id): id is number => id !== null);
    // Both of our entries in one game are always of one championship; the first one names it.
    const championship = championshipsById.get(entriesById.get(ourEntryIds[0])?.championshipId ?? -1);
    const teams = teamsOf(ourEntryIds.flatMap((entryId) => teamIdsByEntry.get(entryId) ?? []));
    return {
      id: game.id,
      date: game.date,
      startTime: game.startTime,
      endTime: game.endTime,
      status: game.status,
      homeScore: game.homeScore,
      awayScore: game.awayScore,
      homePenalties: game.homePenalties,
      awayPenalties: game.awayPenalties,
      periods: game.periods,
      periodMinutes: game.periodMinutes,
      home: sideOf(game.homeEntryId, game.homeOpponentId),
      away: sideOf(game.awayEntryId, game.awayOpponentId),
      venue: venueOf(game.venueId),
      championship: championship
        ? {
            id: championship.id,
            name: championship.name,
            isFriendly: championship.isFriendly,
            periods: championship.periods,
            periodMinutes: championship.periodMinutes,
            logoUrl: photoUrl(championship.logoPhotoId),
          }
        : null,
      teams,
      isMainTeam: mainFootballTeamId !== null && teams.some((team) => team.id === mainFootballTeamId),
    };
  });

  const events: ClubEvent[] = eventRows.sort(byDateAndStart).map((event) => ({
    id: event.id,
    title: event.title,
    date: event.date,
    startTime: event.startTime,
    endDate: event.endDate,
    endTime: event.endTime,
    venue: venueOf(event.venueId),
    teams: teamsOf(teamIdsByEvent.get(event.id) ?? []),
  }));

  return { games, events, teams: clubTeams };
}

/** The same, read once per server render. Server-only: never import this from a "use client" component. */
export const getClubSchedule = cache(loadClubSchedule);
