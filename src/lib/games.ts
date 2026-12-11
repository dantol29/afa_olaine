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
  return logo ? { name, logo } : { name, initials: initialsFor(name), color: colorFor(name) };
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
  "bg-[#167c4c]",
  "bg-[#1687c9]",
  "bg-[#7c3aed]",
];

/** Two-letter (or two-word-initial) fallback badge text for a club with no
 *  logo on file. */
export function initialsFor(name: string) {
  return name
    .split(/[\s/]+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((word) => word[0])
    .join("")
    .toUpperCase();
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
