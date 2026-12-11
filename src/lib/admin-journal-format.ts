// Who and when of a journal row; what changed is told in words by journal-words/.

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
