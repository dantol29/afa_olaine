export type Team = {
  name: string;
  logo?: string;
  initials?: string;
  color?: string;
};

export type UpcomingGame = {
  /** The game's record id; the admin preview of an unsaved game uses a negative id. */
  id: number;
  day: string;
  month: string;
  year: string;
  weekday: string;
  time: string;
  home: Team;
  away: Team;
  venue: string;
  /** Absent or null when the venue has none on file. */
  venueAddress?: string | null;
  league: string;
  leagueLogoUrl?: string | null;
};

/** The league a card names for a friendly game. */
export const FRIENDLY_LEAGUE = "Draudzības spēle";

/** How a club shows on a card: its logo, or initials on a stable color when no logo is on file. */
export function clubDisplay(name: string, logo: string | null): Team {
  return logo ? { name, logo } : { name, initials: shortClubName(name), color: colorFor(name) };
}

export const MONTHS = [
  "JAN",
  "FEB",
  "MAR",
  "APR",
  "MAI",
  "JŪN",
  "JŪL",
  "AUG",
  "SEP",
  "OKT",
  "NOV",
  "DEC",
];

const FALLBACK_TEAM_COLORS = [
  "bg-club-navy",
  "bg-club-red",
  "bg-team-green",
  "bg-team-blue",
  "bg-team-violet",
];

/** A club in three symbols, as the site writes it everywhere (beside a score, on the badge of a club with no logo):
 *  the first three letters or digits of its name, in capitals. */
export function shortClubName(name: string): string {
  return name.replace(/[^\p{L}\p{N}]/gu, "").slice(0, 3).toLocaleUpperCase("lv");
}

/** A stable, deterministic Tailwind background color for a club's fallback
 *  initials badge, so the same name always gets the same color. */
export function colorFor(name: string) {
  let hash = 0;
  for (const char of name) {
    hash = (hash * 31 + char.charCodeAt(0)) % FALLBACK_TEAM_COLORS.length;
  }
  return FALLBACK_TEAM_COLORS[hash];
}
