// How the run history reads to the admin: states, mail, times and counts in Latvian. Pure.

export const RUN_STATUS_LABELS: Readonly<Record<string, string>> = { running: "notiek", success: "izdevās", partial: "daļēji", error: "kļūda" };
export const MAIL_STATUS_LABELS: Readonly<Record<string, string>> = {
  reserved: "tiek sūtīts", sent: "nosūtīts", failed: "kļūda", unknown: "nezināms",
};
export const PROPOSAL_STATUS_LABELS: Readonly<Record<string, string>> = { open: "atvērts", applied: "piemērots", rejected: "noraidīts", outdated: "novecojis" };

const RIGA_DATE_TIME = new Intl.DateTimeFormat("lv-LV", {
  timeZone: "Europe/Riga", day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit",
});
const MS_PER_SECOND = 1000;
const SECONDS_PER_MINUTE = 60;

export function formatRunTime(timestamp: number): string {
  return RIGA_DATE_TIME.format(new Date(timestamp));
}

export const statusLabel = (status: string) => RUN_STATUS_LABELS[status] ?? status;
export const mailLabel = (status: string | null) => (status === null ? "nav" : MAIL_STATUS_LABELS[status] ?? status);

/** "12 s" or "3 min 5 s"; "—" for a run that has not finished. */
export function formatDuration(startedAt: number, finishedAt: number | null): string {
  if (finishedAt === null) return "—";
  const seconds = Math.max(0, Math.round((finishedAt - startedAt) / MS_PER_SECOND));
  return seconds < SECONDS_PER_MINUTE ? `${seconds} s` : `${Math.floor(seconds / SECONDS_PER_MINUTE)} min ${seconds % SECONDS_PER_MINUTE} s`;
}

/** "pievienots 2, mainīts 1, jautājumi 3". */
export function countsText(row: { addedCount: number; autoChangedCount: number; proposalsCount: number }): string {
  return `pievienots ${row.addedCount}, mainīts ${row.autoChangedCount}, jautājumi ${row.proposalsCount}`;
}

/** "no 01.06.2026. 10:00 līdz 01.06.2026. 12:00, 5 reizes" of a series of identical errors. */
export function seriesText(series: { from: number; to: number; times: number }): string {
  return `no ${formatRunTime(series.from)} līdz ${formatRunTime(series.to)}, ${series.times} reizes`;
}

const RIGA_ISO_DAY = new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Riga", year: "numeric", month: "2-digit", day: "2-digit" });

/** "YYYY-MM-DD" of an instant in Riga (what the journal's period filter takes). */
export function rigaIsoDate(timestamp: number): string {
  return RIGA_ISO_DAY.format(new Date(timestamp));
}
