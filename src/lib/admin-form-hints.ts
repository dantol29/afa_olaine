import "server-only";
import { asc, eq } from "drizzle-orm";

import { db } from "@/db/client";
import { events, games, sports, staff, teams, venueAliases, venues } from "@/db/schema";
import { rankByFrequency, rankByRecency } from "@/lib/admin-suggestions";
import { groupTeamOptionsBySport } from "@/lib/news-filters";
import { compareLatvian, sortByName, sortTeams } from "@/lib/ordering";

// What the admin forms offer and suggest. The lists are small (tens of values), so each form gets them whole.

export type TeamOption = { id: number; name: string };
export type AuthorOption = { id: number; name: string; isVisible: boolean };
/** A venue and the other spellings it is known by, so the form can tell which venue a typed name is. */
export type VenueOption = { id: number; name: string; address: string | null; aliases: string[] };

/** Teams in the club's order. Football and futsal may both have a "U15", so a name used twice gets its sport. */
export async function getTeamOptions(): Promise<TeamOption[]> {
  const rows = await db.select({ id: teams.id, name: teams.name, sort: teams.sort, sportName: sports.name })
    .from(teams)
    .innerJoin(sports, eq(sports.id, teams.sportId));
  const counts = new Map<string, number>();
  for (const row of rows) counts.set(row.name, (counts.get(row.name) ?? 0) + 1);
  return sortTeams(rows).map((row) => ({ id: row.id, name: (counts.get(row.name) ?? 0) > 1 ? `${row.name} (${row.sportName})` : row.name }));
}

/** Teams under their sport's name, in the club's team order, for the checkboxes of an article. */
export async function getTeamGroups(): Promise<{ sport: string; options: TeamOption[] }[]> {
  const rows = await db.select({ id: teams.id, name: teams.name, sort: teams.sort, sport: sports.name })
    .from(teams)
    .innerJoin(sports, eq(sports.id, teams.sportId));
  const ordered = sortTeams(rows).sort((a, b) => compareLatvian(a.sport, b.sport));
  return groupTeamOptionsBySport(ordered.map(({ id, name, sport }) => ({ id, name, sport })));
}

/** Article authors: everyone in Vadība, hidden people too (the form shows them greyed). */
export async function getAuthorOptions(): Promise<AuthorOption[]> {
  const rows = await db.select({ id: staff.id, name: staff.name, isVisible: staff.isVisible }).from(staff);
  return sortByName(rows, (row) => row.name);
}

/** Venues of the directory, the most used by games and events first, with their other names. */
export async function getVenueOptions(): Promise<VenueOption[]> {
  const [venueRows, aliasRows, gameRows, eventRows] = await Promise.all([
    db.select({ id: venues.id, name: venues.name, address: venues.address }).from(venues).orderBy(asc(venues.name)),
    db.select({ venueId: venueAliases.ownerId, value: venueAliases.value }).from(venueAliases).where(eq(venueAliases.kind, "name")),
    db.select({ venueId: games.venueId }).from(games),
    db.select({ venueId: events.venueId }).from(events),
  ]);
  const nameById = new Map(venueRows.map((venue) => [venue.id, venue.name]));
  const used = [...gameRows, ...eventRows].map((row) => nameById.get(row.venueId));
  const ranked = rankByFrequency(used, venueRows.map((venue) => venue.name));
  return ranked.map((name) => {
    const venue = venueRows.find((row) => row.name === name)!;
    return { id: venue.id, name, address: venue.address, aliases: aliasRows.filter((alias) => alias.venueId === venue.id).map((alias) => alias.value) };
  });
}

/** Earlier event titles, the latest event first: a series usually changes only its stage number. */
export async function getEventTitleHints(): Promise<string[]> {
  const rows = await db.select({ value: events.title, date: events.date }).from(events);
  return rankByRecency(rows);
}
