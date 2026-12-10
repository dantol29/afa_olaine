// Who and when of a journal row; what changed is told in words by journal-words/.

const RIGA_DATE_TIME = new Intl.DateTimeFormat("lv-LV", {
  timeZone: "Europe/Riga", day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit",
});

export const ACTOR_LABELS: Record<"admin" | "sync" | "system", string> = { admin: "admins", sync: "fons", system: "sistēma" };

/** Date and time in Riga, as the admin reads them. */
export function formatJournalTime(createdAt: number): string {
  return RIGA_DATE_TIME.format(new Date(createdAt));
}
