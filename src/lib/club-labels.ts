import type { PERSON_STATUSES, TEAM_GENDERS } from "@/db/schema";

// Latvian labels of club values, shared by the admin forms (client) and the input checks (server). Only types come
// from the schema, so client components can import this file.

export type TeamGender = (typeof TEAM_GENDERS)[number];
export type PersonStatus = (typeof PERSON_STATUSES)[number];

/** The admin offers men's and women's teams; a mixed team already in the database keeps its value. */
export const GENDER_LABELS: Record<TeamGender, string> = { male: "vīrieši", female: "sievietes", mixed: "jaukta" };

export const STATUS_LABELS: Record<PersonStatus, string> = { active: "aktīvs", former: "bijušais", external: "nav no kluba" };

export function isTeamGender(value: string): value is TeamGender {
  return Object.hasOwn(GENDER_LABELS, value);
}

export function isPersonStatus(value: string): value is PersonStatus {
  return Object.hasOwn(STATUS_LABELS, value);
}

/** Shirt numbers start at 1 (player card, roster rows). */
export const MIN_SHIRT_NUMBER = 1;

/** Players on one side in a championship: the formats the admin picks from with buttons. */
export const PLAYERS_PER_SIDE = [5, 7, 9, 11] as const;

/** "1. līga (Futzāls)": a team's name alone does not say which sport it plays. */
export function teamWithSport(name: string, sportName: string): string {
  return `${name} (${sportName})`;
}

/** Why a team's sport cannot change: said by its form, which closes the choice, and by the save. */
export const TEAM_SPORT_HAS_ROSTERS = "Komandai ir sastāvi, tāpēc sporta veidu mainīt nevar.";
export const TEAM_SPORT_HAS_ENTRIES = "Komanda ir saistīta ar čempionātu pieteikumiem, tāpēc sporta veidu mainīt nevar.";
