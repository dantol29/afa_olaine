// Ielāde → Pieprasījumi: the filters from the address, the period in Riga days, the per-day bars and how numbers,
// purposes and answers read in Latvian. Pure.
import type { RequestOutcome, RequestPurpose } from "@/lib/sync/run/deps";
import { rigaIsoDate } from "@/lib/admin-sync/run-format";

/** Periods the screen offers, in days; the first is the default. Never longer than the log is kept (90 days). */
export const REQUEST_PERIODS = [7, 30, 90] as const;
export type RequestPeriod = (typeof REQUEST_PERIODS)[number];
export const LATEST_REQUESTS_LIMIT = 50;
export const SLOWEST_PAGES_LIMIT = 10;
export const PERIOD_PARAM = "dienas";
export const CONNECTION_PARAM = "pieslegums";

const MS_PER_HOUR = 60 * 60 * 1000;
export const MS_PER_DAY = 24 * MS_PER_HOUR;
const MS_PER_SECOND = 1000;
const BYTES_PER_KB = 1024;
/** Riga is at most this many hours ahead of UTC (summer time). */
const MAX_RIGA_OFFSET_HOURS = 3;
const PERCENT = 100;

export type RequestFilters = { days: RequestPeriod; sourceId: number | null };
type SearchParams = Record<string, string | string[] | undefined>;

const first = (value: string | string[] | undefined) => (Array.isArray(value) ? value[0] : value);

/** The period and the connection from the address: the first value of a repeated one, allowed values only. */
export function parseRequestFilters(params: SearchParams, connectionIds: readonly number[]): RequestFilters {
  const period = first(params[PERIOD_PARAM]);
  const days = REQUEST_PERIODS.find((value) => String(value) === period) ?? REQUEST_PERIODS[0];
  const connection = first(params[CONNECTION_PARAM]);
  const id = connection !== undefined && /^\d{1,9}$/.test(connection) ? Number(connection) : null;
  return { days, sourceId: id !== null && connectionIds.includes(id) ? id : null };
}

/** The first moment of a Riga day ("YYYY-MM-DD"). Riga's offset is whole hours, so the hour it starts is searched. */
export function rigaDayStart(isoDay: string): number {
  const utcMidnight = Date.parse(`${isoDay}T00:00:00Z`);
  for (let hours = MAX_RIGA_OFFSET_HOURS; hours >= 0; hours--) {
    const candidate = utcMidnight - hours * MS_PER_HOUR;
    if (rigaIsoDate(candidate) === isoDay) return candidate;
  }
  return utcMidnight;
}

/** The Riga days of the period, oldest first: today and the days before it. */
export function periodDays(now: number, days: number): string[] {
  const today = Date.parse(`${rigaIsoDate(now)}T00:00:00Z`);
  return Array.from({ length: days }, (_, index) => new Date(today - (days - 1 - index) * MS_PER_DAY).toISOString().slice(0, 10));
}

/** Where the period starts: the beginning of its first Riga day. */
export const periodStart = (now: number, days: number) => rigaDayStart(periodDays(now, days)[0]);

export type HourCount = { hour: number; count: number; errors: number };
export type DayBar = { day: string; count: number; errors: number; heightPercent: number };

/** Hourly counts (hour = ms / 1 h) folded into the Riga days of the period, with each bar's height against the highest. */
export function dayBars(hours: readonly HourCount[], days: readonly string[]): DayBar[] {
  const totals = new Map(days.map((day) => [day, { count: 0, errors: 0 }]));
  for (const { hour, count, errors } of hours) {
    const total = totals.get(rigaIsoDate(hour * MS_PER_HOUR));
    if (!total) continue;
    total.count += count;
    total.errors += errors;
  }
  const highest = Math.max(0, ...[...totals.values()].map((total) => total.count));
  return days.map((day) => {
    const { count, errors } = totals.get(day)!;
    return { day, count, errors, heightPercent: highest === 0 ? 0 : Math.round((count / highest) * PERCENT) };
  });
}

const NUMBER = new Intl.NumberFormat("lv-LV");
const ONE_DECIMAL = new Intl.NumberFormat("lv-LV", { minimumFractionDigits: 1, maximumFractionDigits: 1 });

/** "1 240". */
export const formatCount = (value: number) => NUMBER.format(value);

/** An average time: "0,9 s"; "—" when there is nothing to average. */
export function formatSeconds(ms: number | null): string {
  return ms === null ? "—" : `${ONE_DECIMAL.format(ms / MS_PER_SECOND)} s`;
}

/** "512 B", "3,4 kB", "38,0 MB". */
export function formatBytes(bytes: number): string {
  if (bytes < BYTES_PER_KB) return `${NUMBER.format(bytes)} B`;
  if (bytes < BYTES_PER_KB * BYTES_PER_KB) return `${ONE_DECIMAL.format(bytes / BYTES_PER_KB)} kB`;
  return `${ONE_DECIMAL.format(bytes / (BYTES_PER_KB * BYTES_PER_KB))} MB`;
}

/** "10.12." of a "YYYY-MM-DD" day, for the bars. */
export const shortDay = (isoDay: string) => `${isoDay.slice(8, 10)}.${isoDay.slice(5, 7)}.`;

export const PURPOSE_LABELS: Readonly<Record<RequestPurpose, string>> = {
  list: "komandas lapa", list_page: "saraksta lapa", protocol: "protokols", roster: "sastāvs",
  viola_list: "Viola saraksts", viola_game: "Viola spēle", other: "cits",
};
export const purposeLabel = (purpose: string) => PURPOSE_LABELS[purpose as RequestPurpose] ?? purpose;

const OUTCOME_LABELS: Readonly<Record<Exclude<RequestOutcome, "ok" | "http_error">, string>> = {
  network_error: "tīkla kļūda", too_large: "par lielu", redirect: "novirzīšana", refused: "atteikts",
};

/** The answer column: the HTTP status of an answer, else what happened ("tīkla kļūda", "par lielu", …). */
export function answerText(row: { outcome: string; httpStatus: number | null }): string {
  if ((row.outcome === "ok" || row.outcome === "http_error") && row.httpStatus !== null) return String(row.httpStatus);
  return OUTCOME_LABELS[row.outcome as keyof typeof OUTCOME_LABELS] ?? row.outcome;
}

/** Sent and not answered well; a refused address was never sent, so it is not an error of the source. */
export const isFailed = (outcome: string) => outcome !== "ok" && outcome !== "refused";

/** "1 pieprasījums", "21 pieprasījums", "11 pieprasījumi", "5 pieprasījumi". */
export function requestsText(count: number): string {
  const singular = count % 10 === 1 && count % 100 !== 11;
  return `${formatCount(count)} ${singular ? "pieprasījums" : "pieprasījumi"}`;
}
