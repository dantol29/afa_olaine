import { isPersonStatus } from "@/lib/club-labels";
import type { Answers, PersonAnswer } from "@/lib/preview/roster-plan";

// Input of "Importēt sarakstu": the pasted text, the "surname first" tick, and on saving the answers and the row versions the admin saw. All of
// it comes from the browser, so every shape is checked here and every meaning again against the database in the save.

/** A roster of a few dozen lines fits many times over; a longer text is a wrong paste. */
export const MAX_IMPORT_TEXT_LENGTH = 20_000;

export const BROKEN_INPUT = "Neizdevās nolasīt importa datus. Atjaunojiet lapu un pārbaudiet vēlreiz.";

export type RosterImportSubmission = { text: string; surnameFirst: boolean; answers: Answers; versions: Record<string, string> };

export function parseImportText(raw: unknown): { text: string } | { error: string } {
  if (typeof raw !== "string") return { error: BROKEN_INPUT };
  if (!raw.trim()) return { error: "Ielīmējiet sarakstu." };
  if (raw.length > MAX_IMPORT_TEXT_LENGTH) return { error: "Saraksts ir pārāk garš." };
  return { text: raw };
}

export function parseSurnameFirst(raw: unknown): { surnameFirst: boolean } | { error: string } {
  return typeof raw === "boolean" ? { surnameFirst: raw } : { error: BROKEN_INPUT };
}

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function parseAnswer(raw: unknown): PersonAnswer | null {
  if (!isRecord(raw)) return null;
  if (raw.kind === "skip") return { kind: "skip" };
  if (raw.kind === "player") {
    return Number.isSafeInteger(raw.playerId) && (raw.playerId as number) > 0 ? { kind: "player", playerId: raw.playerId as number } : null;
  }
  if (raw.kind === "new") {
    const { name, birthdate, status, approximateDate } = raw;
    if (typeof name !== "string" || typeof birthdate !== "string" || typeof status !== "string" || typeof approximateDate !== "boolean") return null;
    if (!isPersonStatus(status)) return null;
    return { kind: "new", name, birthdate, status, approximateDate };
  }
  return null;
}

/** The admin's answers and the row versions the admin saw, as a preview save sends them; shared by every preview. */
export function parsePreviewAnswers(raw: unknown): { answers: Answers; versions: Record<string, string> } | { error: string } {
  if (!isRecord(raw) || !isRecord(raw.answers) || !isRecord(raw.versions)) return { error: BROKEN_INPUT };
  const answers: Answers = {};
  for (const [key, value] of Object.entries(raw.answers)) {
    const answer = parseAnswer(value);
    if (!answer) return { error: BROKEN_INPUT };
    answers[key] = answer;
  }
  const versions: Record<string, string> = {};
  for (const [key, value] of Object.entries(raw.versions)) {
    if (typeof value !== "string") return { error: BROKEN_INPUT };
    versions[key] = value;
  }
  return { answers, versions };
}

export function parseRosterImportSubmission(raw: unknown): { submission: RosterImportSubmission } | { error: string } {
  const parsed = parsePreviewAnswers(raw);
  if ("error" in parsed) return parsed;
  const fields = raw as Record<string, unknown>;
  const text = parseImportText(fields.text);
  if ("error" in text) return text;
  const order = parseSurnameFirst(fields.surnameFirst);
  if ("error" in order) return order;
  return { submission: { text: text.text, surnameFirst: order.surnameFirst, ...parsed } };
}
