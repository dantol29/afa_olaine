// How the run history reads to the admin: states, mail, times and counts in Latvian. Pure.
import { SEASON_YEAR_WARNING_HEAD } from "@/lib/rules/warnings";
import { WRITE_RIGHT_MS } from "@/lib/sync/run/limits";

export const RUN_STATUS_LABELS: Readonly<Record<string, string>> = { running: "notiek", success: "izdevās", partial: "daļēji", error: "kļūda" };
export const MAIL_STATUS_LABELS: Readonly<Record<string, string>> = {
  reserved: "tiek sūtīts", sent: "nosūtīts", failed: "kļūda", unknown: "nezināms",
};
export const PROPOSAL_STATUS_LABELS: Readonly<Record<string, string>> = { open: "atvērts", applied: "piemērots", rejected: "noraidīts", outdated: "novecojis" };

const RIGA_DATE_TIME = new Intl.DateTimeFormat("lv-LV", {
  timeZone: "Europe/Riga", day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit",
});
const RIGA_SHORT = new Intl.DateTimeFormat("en-GB", {
  timeZone: "Europe/Riga", day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23",
});
const MS_PER_SECOND = 1000;
const SECONDS_PER_MINUTE = 60;

export function formatRunTime(timestamp: number): string {
  return RIGA_DATE_TIME.format(new Date(timestamp));
}

/** «10.12. 21:40» in Riga: how a load is named where a short mention is enough. */
export function formatRunShort(timestamp: number): string {
  const parts = Object.fromEntries(RIGA_SHORT.formatToParts(new Date(timestamp)).map((part) => [part.type, part.value]));
  return `${parts.day}.${parts.month}. ${parts.hour}:${parts.minute}`;
}

export const INTERRUPTED_RUN_LABEL = "pārtraukta";
export const NO_SOURCES_LABEL = "nebija neviena avota";

/**
 * The state of a run or of one connection's row in it, as the admin reads it. The stored status alone would call a cut
 * off run "notiek" until the next one closes it, and a run that had nothing to read "izdevās". `sourceCount`: the
 * number of connection rows, for a whole run only.
 */
export function statusLabel(row: { status: string; startedAt: number }, { sourceCount, now = Date.now() }: { sourceCount?: number; now?: number } = {}): string {
  if (row.status === "running" && row.startedAt <= now - WRITE_RIGHT_MS) return INTERRUPTED_RUN_LABEL;
  if (row.status === "success" && sourceCount === 0) return NO_SOURCES_LABEL;
  return RUN_STATUS_LABELS[row.status] ?? row.status;
}
export const mailLabel = (status: string | null) => (status === null ? "nav" : MAIL_STATUS_LABELS[status] ?? status);

/** "12 s" or "3 min 5 s"; "—" for a run that has not finished. */
export function formatDuration(startedAt: number, finishedAt: number | null): string {
  if (finishedAt === null) return "—";
  const seconds = Math.max(0, Math.round((finishedAt - startedAt) / MS_PER_SECOND));
  return seconds < SECONDS_PER_MINUTE ? `${seconds} s` : `${Math.floor(seconds / SECONDS_PER_MINUTE)} min ${seconds % SECONDS_PER_MINUTE} s`;
}

/** A journal row the sync wrote, as far as the wording needs it. */
export type ChangeMark = { table: string; recordKey: string; action: string };

/**
 * What a run changed, by what was changed. Read from the journal, not from the counts of `sync_runs`: `changed` there
 * mixes games, roster rows and logos, and a player added to a roster moves neither count.
 */
export type RunChanges = {
  newGames: number; changedGames: number; newInRoster: number; changedInRoster: number; logos: number;
  /** Something else was written: never said to be nothing. */
  other: boolean;
};

export const NO_CHANGES: RunChanges = { newGames: 0, changedGames: 0, newInRoster: 0, changedInRoster: 0, logos: 0, other: false };

/** Rows that come with a change of a game, and are told by it. */
const GAME_PART_TABLES: ReadonlySet<string> = new Set(["game_sources", "game_events", "game_lineups", "game_staff", "game_referees"]);

export function runChanges(marks: readonly ChangeMark[]): RunChanges {
  const keys = (table: string, action: string) => new Set(marks.filter((mark) => mark.table === table && mark.action === action).map((mark) => mark.recordKey));
  const created = keys("games", "create");
  const changedGames = [...keys("games", "update")].filter((key) => !created.has(key)).length;
  const newInRoster = keys("entry_rosters", "create").size;
  const changedInRoster = keys("entry_rosters", "update").size;
  const logos = keys("opponents", "update").size;
  // Only the actions counted above are told by them: a deleted game or roster row, say, is still «citas izmaiņas».
  const told = ({ table, action }: ChangeMark) => ((table === "games" || table === "entry_rosters") && (action === "create" || action === "update"))
    || (table === "opponents" && action === "update")
    || (GAME_PART_TABLES.has(table) && created.size + changedGames > 0)
    // A player's number in the source is remembered with the roster row; a logo comes with its picture.
    || (table === "player_aliases" && newInRoster + changedInRoster > 0) || (table === "photos" && logos > 0);
  return { newGames: created.size, changedGames, newInRoster, changedInRoster, logos, other: marks.some((mark) => !told(mark)) };
}

export function mergeChanges(list: readonly RunChanges[]): RunChanges {
  return list.reduce((sum, one) => ({
    newGames: sum.newGames + one.newGames, changedGames: sum.changedGames + one.changedGames,
    newInRoster: sum.newInRoster + one.newInRoster, changedInRoster: sum.changedInRoster + one.changedInRoster,
    logos: sum.logos + one.logos, other: sum.other || one.other,
  }), NO_CHANGES);
}

/** The writes of each connection row: its connection's, between its start and its end (or its right to write). */
export function changesByRow(
  rows: readonly { id: number; sourceId: number | null; startedAt: number; finishedAt: number | null }[],
  marks: readonly (ChangeMark & { sourceId: number | null; createdAt: number })[],
  now: number = Date.now(),
): Record<number, RunChanges> {
  return Object.fromEntries(rows.map((row) => {
    const until = row.finishedAt ?? Math.min(now, row.startedAt + WRITE_RIGHT_MS);
    return [row.id, runChanges(marks.filter((mark) => mark.sourceId === row.sourceId && mark.createdAt >= row.startedAt && mark.createdAt <= until))];
  }));
}

/** Latvian: 1, 21, 31… take the singular; 11 does not. */
const byNumber = (count: number, one: string, many: string) => (count % 10 === 1 && count % 100 !== 11 ? one : many);

/** «pievienotas 2 spēles, mainīta 1 spēle»; null when nothing was written. */
export function changesText(changes: RunChanges): string | null {
  const part = (count: number, one: (n: number) => string, many: (n: number) => string) => (count === 0 ? [] : [byNumber(count, one(count), many(count))]);
  const parts = [
    ...part(changes.newGames, (n) => `pievienota ${n} spēle`, (n) => `pievienotas ${n} spēles`),
    ...part(changes.changedGames, (n) => `mainīta ${n} spēle`, (n) => `mainītas ${n} spēles`),
    ...part(changes.newInRoster, (n) => `sastāvā pievienots ${n} spēlētājs`, (n) => `sastāvā pievienoti ${n} spēlētāji`),
    ...part(changes.changedInRoster, (n) => `sastāvā mainīts ${n} spēlētājs`, (n) => `sastāvā mainīti ${n} spēlētāji`),
    ...part(changes.logos, (n) => `mainīts ${n} pretinieka logo`, (n) => `mainīti ${n} pretinieku logo`),
    ...(changes.other ? ["citas izmaiņas"] : []),
  ];
  return parts.length === 0 ? null : parts.join(", ");
}

export const NO_CHANGES_TEXT = "bez izmaiņām";
export const RUNNING_LABEL = RUN_STATUS_LABELS.running;

export const openQuestionsText = (count: number) => `${count} ${byNumber(count, "jautājums", "jautājumi")} gaida atbildi`;

const isRunningStatus = (row: { status: string; startedAt: number }, now: number) => row.status === "running" && statusLabel(row, { now }) !== INTERRUPTED_RUN_LABEL;

/** «10.12.2026. 21:40 — mainīta 1 spēle»: one connection's last load as text. */
export function lastRunLine(row: SourceRunRow, found: RunChanges, now: number = Date.now()): string {
  return `${formatRunTime(row.startedAt)} — ${sourceRunLine(describeSourceRun(row, found, now))}`;
}

/** «neizdevās: …», «daļēji: …», «pārtraukta»; null when the row did not fail. */
function troubleText(row: { status: string; startedAt: number }, reason: string | null, now: number): string | null {
  if (statusLabel(row, { now }) === INTERRUPTED_RUN_LABEL) return INTERRUPTED_RUN_LABEL;
  const head = row.status === "error" ? "neizdevās" : row.status === "partial" ? RUN_STATUS_LABELS.partial : null;
  if (head === null) return null;
  return reason ? `${head}: ${reason}` : head;
}

export type SourceRunOutcome = {
  trouble: string | null;
  changes: string | null;
  /** New questions and suggestions of this load (one stored number for both). */
  asked: string | null;
  /** Said beside any status: the season-year warning. */
  warning: string | null;
  /** Read well, nothing new: the only case that may be called «bez izmaiņām». */
  quiet: boolean;
};

type SourceRunRow = { status: string; startedAt: number; addedCount: number; autoChangedCount: number; proposalsCount: number; errorText: string | null };

export function describeSourceRun(row: SourceRunRow, found: RunChanges, now: number = Date.now()): SourceRunOutcome {
  const parts = (row.errorText ?? "").split("; ").filter(Boolean);
  const warnings = parts.filter((part) => part.startsWith(SEASON_YEAR_WARNING_HEAD));
  const reason = parts.filter((part) => !warnings.includes(part)).join("; ") || null;
  const trouble = troubleText(row, reason, now);
  // The stored counts stand even where the journal has no row to show for them.
  const newGames = Math.max(found.newGames, row.addedCount);
  const unnamed = row.autoChangedCount > 0 && found.changedGames + found.changedInRoster + found.logos === 0;
  const changes = changesText({ ...found, newGames, other: found.other || unnamed });
  const asked = row.proposalsCount > 0 ? `jauni jautājumi un ieteikumi: ${row.proposalsCount}` : null;
  const warning = [...(trouble === null && reason ? [reason] : []), ...warnings].join("; ") || null;
  const quiet = row.status === "success" && !changes && !asked && !warning;
  return { trouble, changes, asked, warning, quiet };
}

/** The same in one line, for the places that show one connection's last load as text. */
export function sourceRunLine({ trouble, changes, asked, warning, quiet }: SourceRunOutcome): string {
  if (quiet) return NO_CHANGES_TEXT;
  // Neither quiet nor with anything to say: still going.
  return [trouble, changes, asked, warning].filter(Boolean).join("; ") || RUNNING_LABEL;
}

/** A whole run's own error without the «kļūda: » it is stored with: the screen says «neizdevās» already. */
export const runErrorText = (text: string) => text.replace(/^kļūda: /, "");

type WholeRunRow = { status: string; startedAt: number; errorText: string | null; emailStatus: string | null; emailError: string | null };

/** What a whole run says of itself, apart from its connections' rows. */
export function describeRun(run: WholeRunRow, sourceCount: number, now: number = Date.now()): { state: string | null; trouble: string | null; letter: string | null } {
  const state = isRunningStatus(run, now) ? RUNNING_LABEL : run.status === "success" && sourceCount === 0 ? NO_SOURCES_LABEL : null;
  // A partial or failed run without its own text is the sum of its connections' rows, unless it has none.
  const hasOwn = run.errorText !== null || sourceCount === 0 || statusLabel(run, { now }) === INTERRUPTED_RUN_LABEL;
  const trouble = hasOwn ? troubleText(run, run.errorText && runErrorText(run.errorText), now) : null;
  const unsent = run.emailStatus === "failed" ? "Vēstule netika nosūtīta" : run.emailStatus === "unknown" ? "Nav zināms, vai vēstule nosūtīta" : null;
  return { state, trouble, letter: unsent && (run.emailError ? `${unsent}: ${run.emailError}` : unsent) };
}

/** What one line of the history says of a whole run; `quiet`: nothing to report, so it may be folded with others. */
export function describeRunEntry<Source extends SourceRunRow & { id: number }>(
  run: WholeRunRow, sources: readonly Source[], changes: Record<number, RunChanges>, now: number = Date.now(),
) {
  const own = describeRun(run, sources.length, now);
  const notable = sources.map((row) => ({ row, outcome: describeSourceRun(row, changes[row.id] ?? NO_CHANGES, now) })).filter(({ outcome }) => !outcome.quiet);
  // A run that did not succeed is never called quiet, even with nothing to point at.
  const trouble = own.trouble ?? (run.status !== "success" && notable.length === 0 && !own.state ? statusLabel(run, { now }) : null);
  const quiet = !trouble && !own.state && !own.letter && notable.length === 0;
  return { own, notable, trouble, quiet };
}

/** «10.12. 06:00 – 18:00», with the second date when it is another day in Riga. */
export function formatRunRange(from: number, to: number): string {
  const end = formatRunShort(to);
  return `${formatRunShort(from)} – ${rigaIsoDate(from) === rigaIsoDate(to) ? end.split(" ")[1] : end}`;
}

export const loadingsText = (count: number) => `${count} ${byNumber(count, "ielāde", "ielādes")}`;
export const NO_LOADS_TEXT = "Ielāžu nebija";

/** "no 01.06.2026. 10:00 līdz 01.06.2026. 12:00, 5 reizes" of a series of identical errors. */
export function seriesText(series: { from: number; to: number; times: number }): string {
  return `no ${formatRunTime(series.from)} līdz ${formatRunTime(series.to)}, ${series.times} reizes`;
}

const RIGA_ISO_DAY = new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Riga", year: "numeric", month: "2-digit", day: "2-digit" });

/** "YYYY-MM-DD" of an instant in Riga (what the journal's period filter takes). */
export function rigaIsoDate(timestamp: number): string {
  return RIGA_ISO_DAY.format(new Date(timestamp));
}
