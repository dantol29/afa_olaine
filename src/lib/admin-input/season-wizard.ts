import { isRecord } from "@/lib/admin-input/roster-import";

// Input of the "Jauna sezona" wizard: which season receives the rosters and where each player of the current season
// goes. It all comes from the browser, so every shape is checked here and every meaning again against the database
// in the plan.

export const BROKEN_WIZARD_INPUT = "Neizdevās nolasīt vedņa datus. Atjaunojiet lapu un pārbaudiet vēlreiz.";
const MAX_SEASON_NAME_LENGTH = 40;
/** A club has a few hundred roster rows; far more is a broken request. */
const MAX_WIZARD_MOVES = 2000;

/** The season that receives the rosters: a new one by name, or a draft season that already exists. */
export type WizardSeason = { kind: "new"; name: string } | { kind: "draft"; seasonId: number };

/** One row of the current season and the team it goes to; null means nowhere (the player is not carried over). */
export type WizardMove = { rowId: number; targetTeamId: number | null };

export type WizardInput = { sportId: number; season: WizardSeason; moves: WizardMove[] };

function isId(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value > 0;
}

function parseSeason(raw: unknown): WizardSeason | { error: string } {
  if (!isRecord(raw)) return { error: BROKEN_WIZARD_INPUT };
  if (raw.kind === "draft") return isId(raw.seasonId) ? { kind: "draft", seasonId: raw.seasonId } : { error: BROKEN_WIZARD_INPUT };
  if (raw.kind !== "new" || typeof raw.name !== "string") return { error: BROKEN_WIZARD_INPUT };
  const name = raw.name.trim();
  if (!name) return { error: "Ievadiet jaunās sezonas nosaukumu." };
  if (name.length > MAX_SEASON_NAME_LENGTH) return { error: "Sezonas nosaukums ir pārāk garš." };
  return { kind: "new", name };
}

export function parseWizardInput(raw: unknown): WizardInput | { error: string } {
  if (!isRecord(raw) || !isId(raw.sportId) || !Array.isArray(raw.moves) || raw.moves.length > MAX_WIZARD_MOVES) return { error: BROKEN_WIZARD_INPUT };
  const season = parseSeason(raw.season);
  if ("error" in season) return season;
  const moves: WizardMove[] = [];
  const seen = new Set<number>();
  for (const move of raw.moves) {
    if (!isRecord(move) || !isId(move.rowId) || (move.targetTeamId !== null && !isId(move.targetTeamId)) || seen.has(move.rowId)) {
      return { error: BROKEN_WIZARD_INPUT };
    }
    seen.add(move.rowId);
    moves.push({ rowId: move.rowId, targetTeamId: move.targetTeamId });
  }
  return { sportId: raw.sportId, season, moves };
}

/** A plan and the version the admin saw, as the save sends them. */
export function parseWizardSubmission(raw: unknown): { input: WizardInput; version: string } | { error: string } {
  if (!isRecord(raw) || typeof raw.version !== "string" || !raw.version) return { error: BROKEN_WIZARD_INPUT };
  const input = parseWizardInput(raw.input);
  return "error" in input ? input : { input, version: raw.version };
}
