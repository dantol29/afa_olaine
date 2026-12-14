// Who and when of a journal row; what changed is told in words by journal-words/.
import { formatFullDate } from "@/lib/date-display";

const RIGA_DATE_TIME = new Intl.DateTimeFormat("lv-LV", {
  timeZone: "Europe/Riga", day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit",
});

export const ACTOR_LABELS: Record<"admin" | "sync" | "system", string> = { admin: "admins", sync: "fons", system: "sistēma" };

export type AdminName = { displayName: string; isActive: boolean };

/**
 * The «Kas» cell: the person who changed or clicked, with a second line for what a sync row says besides. A row of the
 * sync with a person is their answer to its question; without one it is the background's own work.
 */
export function whoOf(
  row: { actor: "admin" | "sync" | "system"; userId: number | null },
  names: ReadonlyMap<number, AdminName>,
  connection: string | null,
): { name: string; note: string | null } {
  const person = row.userId === null ? undefined : names.get(row.userId);
  if (!person) return { name: ACTOR_LABELS[row.actor], note: connection };
  const name = person.isActive ? person.displayName : `${person.displayName} (konts atslēgts)`;
  if (row.actor !== "sync") return { name, note: null };
  return { name, note: ["atbilde ielādei", connection].filter(Boolean).join(" · ") };
}

/** Date and time in Riga, as the admin reads them. */
export function formatJournalTime(createdAt: number): string {
  return RIGA_DATE_TIME.format(new Date(createdAt));
}

const RIGA_DAY = new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Riga", year: "numeric", month: "2-digit", day: "2-digit" });

const RIGA_CLOCK = new Intl.DateTimeFormat("lv-LV", { timeZone: "Europe/Riga", hour: "2-digit", minute: "2-digit" });
// A date key is read at noon UTC, so no time zone moves it to another day.
const WEEKDAY = new Intl.DateTimeFormat("lv-LV", { timeZone: "UTC", weekday: "long" });

/** The time of a row under its day's heading. */
export function formatJournalClock(createdAt: number): string {
  return RIGA_CLOCK.format(new Date(createdAt));
}

/** "2026-12-13" → "Svētdiena, 13.12.2026." */
export function formatJournalDay(day: string): string {
  const weekday = WEEKDAY.format(new Date(`${day}T12:00:00Z`));
  return `${weekday.charAt(0).toLocaleUpperCase("lv")}${weekday.slice(1)}, ${formatFullDate(day)}.`;
}

/** The rows of the journal by their day in Riga, keeping the order given. A day is listed once, at its first row:
 *  a row written out of turn joins it. */
export function groupJournalByDay<Row extends { createdAt: number }>(rows: readonly Row[]): { day: string; rows: Row[] }[] {
  const days = new Map<string, Row[]>();
  for (const row of rows) {
    const day = RIGA_DAY.format(new Date(row.createdAt));
    const found = days.get(day);
    if (found) found.push(row);
    else days.set(day, [row]);
  }
  return [...days].map(([day, dayRows]) => ({ day, rows: dayRows }));
}

/** An empty «Vēsture» tab. `keptSince` is when the data was moved into this database; null for one set up new, whose
 *  history is complete. It does not claim the record itself was moved: records carry no mark of that. */
export function emptyHistoryText(keptSince: number | null): string {
  if (keptSince === null) return "Izmaiņu vēl nav.";
  return `Izmaiņu vēl nav. Vēsturi krāj kopš pārejas uz jauno datubāzi ${formatFullDate(RIGA_DAY.format(new Date(keptSince)))}; agrāku ierakstu nav.`;
}
