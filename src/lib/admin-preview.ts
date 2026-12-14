// Builds the public card of a game or event from what the admin form holds right now, so the form can show the card
// before anything is saved. Empty fields show as placeholders; everything else follows the public pages' rules.
import type { MatchCardGame } from "@/components/match-card";
import { clubDisplay, FRIENDLY_LEAGUE, MONTHS } from "@/lib/games";
import type { ScheduleEvent } from "@/lib/schedule";

const EMPTY_TIME = "--:--";
const PLACEHOLDER = { home: "Mājinieki", away: "Viesi", title: "Nosaukums", location: "Vieta" };
const DATE_KEY_PATTERN = /^(\d{4})-(\d{2})-(\d{2})$/;

function dateParts(dateKey: string) {
  const match = DATE_KEY_PATTERN.exec(dateKey);
  if (!match) return { day: "--", month: "---", year: "----" };
  const [, year, month, day] = match;
  return { day, month: MONTHS[Number(month) - 1] ?? "---", year };
}

function parseScore(value: string): number | null {
  return /^\d+$/.test(value.trim()) ? Number(value) : null;
}

export type PreviewSide = { kind: "entry" | "opponent"; id: number };

export type GamePreviewValues = {
  championshipId: number;
  home: PreviewSide;
  away: PreviewSide;
  date: string;
  startTime: string;
  venue: string;
  status: string;
  homeScore: string;
  awayScore: string;
  homePenalties: string;
  awayPenalties: string;
};

export type GamePreviewChoices = {
  championships: readonly { id: number; name: string; isFriendly: boolean; logoUrl: string | null }[];
  entries: readonly { id: number; name: string }[];
  opponents: readonly { id: number; name: string; logoUrl: string | null }[];
  venues: readonly { name: string; address: string | null }[];
  clubCrest: string;
};

const EMPTY_CLUB_BADGE = { initials: "?", color: "bg-white/10" };

/** Our side wears the club's crest, an opponent its logo or initials: as the public card does. */
function previewClub(side: PreviewSide, placeholder: string, choices: GamePreviewChoices) {
  if (side.kind === "entry") {
    const entry = choices.entries.find((candidate) => candidate.id === side.id);
    if (entry) return clubDisplay(entry.name, choices.clubCrest);
  } else {
    const opponent = choices.opponents.find((candidate) => candidate.id === side.id);
    if (opponent) return clubDisplay(opponent.name, opponent.logoUrl);
  }
  return { name: placeholder, ...EMPTY_CLUB_BADGE };
}

/** The card of a game as the form holds it, by the rules of the public card (schedule-server.ts `gameCard`). */
export function buildGamePreview(values: GamePreviewValues, choices: GamePreviewChoices): MatchCardGame {
  const championship = choices.championships.find((candidate) => candidate.id === values.championshipId);
  const friendly = !championship || championship.isFriendly;
  const venueName = values.venue.trim();
  const venue = choices.venues.find((candidate) => candidate.name === venueName);
  return {
    id: -1,
    ...dateParts(values.date),
    weekday: "",
    time: values.startTime || EMPTY_TIME,
    home: previewClub(values.home, PLACEHOLDER.home, choices),
    away: previewClub(values.away, PLACEHOLDER.away, choices),
    venue: venueName || PLACEHOLDER.location,
    venueAddress: venue?.address ?? null,
    league: friendly ? FRIENDLY_LEAGUE : championship.name,
    leagueLogoUrl: friendly ? null : championship.logoUrl,
    homeScore: parseScore(values.homeScore),
    awayScore: parseScore(values.awayScore),
    homePenalties: parseScore(values.homePenalties),
    awayPenalties: parseScore(values.awayPenalties),
    isTechnical: values.status === "technical",
    isPostponed: values.status === "postponed",
  };
}

export type EventPreviewValues = {
  title: string;
  date: string;
  /** Empty for a one-day event. */
  endDate: string;
  startTime: string;
  endTime: string;
  location: string;
  /** The chosen venue's address; null for a new venue or one without an address. */
  address: string | null;
  /** Ticked teams; none means the event belongs to no team. */
  teamIds: readonly number[];
};

export function buildEventPreview(values: EventPreviewValues, teams: readonly { id: number; name: string }[]): ScheduleEvent {
  // `teams` is already in the club's team order, so the ticked ones keep it.
  return {
    id: -1,
    title: values.title.trim() || PLACEHOLDER.title,
    ...dateParts(values.date),
    rawDate: values.date,
    rawEndDate: values.endDate && values.endDate !== values.date ? values.endDate : null,
    startTime: values.startTime || EMPTY_TIME,
    endTime: values.endTime || EMPTY_TIME,
    location: values.location.trim() || PLACEHOLDER.location,
    address: values.address?.trim() || null,
    teams: teams.filter((team) => values.teamIds.includes(team.id)).map((team, sort) => ({ id: team.id, name: team.name, sort })),
    href: null,
    isPast: false,
  };
}
