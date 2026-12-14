// Where «Jauna sezona» sends each player, as chosen on the screen, and who is too old for that team.
import { minBirthYear } from "@/lib/rules/warnings";

export const SAME_TEAM = "same";
export const NOWHERE = "none";

/** The value of a target select: SAME_TEAM, NOWHERE or a team id. */
export type Choice = string;

export function targetOf(choice: Choice, fromTeamId: number): number | null {
  if (choice === SAME_TEAM) return fromTeamId;
  if (choice === NOWHERE) return null;
  return Number(choice);
}

type Choices = {
  teams: readonly { id: number; name: string; isActive: boolean }[];
  rows: readonly { rowId: number; teamId: number; birthYear: number }[];
  teamChoice: Readonly<Record<number, Choice>>;
  rowChoice: Readonly<Record<number, Choice>>;
  /** The season being filled. Without a year in its name there is no limit: the current year would be the old season's. */
  seasonName: string;
};

/** The first birth year the chosen team allows, when a player born that year is older than that; else null. */
export function outgrownYear({ teams, seasonName }: Pick<Choices, "teams" | "seasonName">, birthYear: number, targetId: number | null): number | null {
  const team = teams.find((candidate) => candidate.id === targetId);
  const minYear = team && /\d{4}/.test(seasonName) ? minBirthYear(team.name, seasonName, 0) : null;
  return minYear !== null && birthYear < minYear ? minYear : null;
}

/** The rows marked «par vecu», by row id with the first birth year allowed: rows of the active teams, the ones shown. */
export function outgrownRows(choices: Choices): Map<number, number> {
  const shown = new Set(choices.teams.filter((team) => team.isActive).map((team) => team.id));
  return new Map(choices.rows.filter((row) => shown.has(row.teamId)).flatMap((row): [number, number][] => {
    const choice = choices.rowChoice[row.rowId] || choices.teamChoice[row.teamId] || SAME_TEAM;
    const minYear = outgrownYear(choices, row.birthYear, targetOf(choice, row.teamId));
    return minYear === null ? [] : [[row.rowId, minYear]];
  }));
}

/** The rows' own choices after «Nepārnest visus par vecu»: every marked player goes nowhere. */
export function withoutOutgrown(choices: Choices): Record<number, Choice> {
  return { ...choices.rowChoice, ...Object.fromEntries([...outgrownRows(choices).keys()].map((rowId) => [rowId, NOWHERE])) };
}
