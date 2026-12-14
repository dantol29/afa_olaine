// The one line about loading on Sākums, and a line for each connection that needs a look. Everything else about
// loads (every connection's last run, its state, the last 7 days) is on Ielāde → Pārbaude. Pure.
import { formatRunShort, INTERRUPTED_RUN_LABEL, runErrorText, statusLabel } from "@/lib/admin-sync/run-format";
import { failedText } from "@/lib/admin-sync/stats";
import { staleConnections } from "@/lib/rules/warnings";

type RunRow = { status: string; startedAt: number; errorText: string | null };

/** An enabled connection as Sākums judges it. */
export type HomeSource = {
  id: number; entryId: number; label: string;
  /** Read by the schedule («Ielādēt automātiski»); otherwise only by hand. */
  isScheduled: boolean;
  /** Its connecting (Ielāde → Pieslēgt) waits for answers: Pārbaude shows «Turpināt pieslēgšanu». */
  isUnfinished: boolean;
  createdAt: number;
  lastRun: RunRow | null;
  lastSuccessAt: number | null; failedInARow: number; openQuestions: number;
};

export type LoadingSummary = {
  /** What follows «Ielāde:». */
  state: string;
  /** When the latest load started: the latest whole load or a load of an automatic connection. */
  lastAt: number | null;
  /** The latest whole load's own failure (not one of its connections'), as Pārbaude shows it above the connections. */
  run: string | null;
  attention: { id: number; entryId: number; label: string; problems: string[] }[];
};

const MANUAL_LABEL = "tikai ar roku";

/** How a failed run ended, or null when it did not fail. */
function endedText(run: RunRow, now: number): string | null {
  if (statusLabel(run, { now }) === INTERRUPTED_RUN_LABEL) return "pēdējā ielāde pārtraukta";
  if (run.status === "error") return "pēdējā ielāde beidzās ar kļūdu";
  if (run.status === "partial") return "pēdējā ielāde izdevās daļēji";
  return null;
}

const withError = (text: string, errorText: string | null) => (errorText ? `${text}: ${errorText}` : text);

function isStale(source: HomeSource, now: number): boolean {
  const runs = source.lastSuccessAt === null ? [] : [{ sourceId: source.id, status: "success" as const, startedAt: source.lastSuccessAt }];
  return staleConnections([{ id: source.id, isEnabled: true, isScheduled: source.isScheduled, createdAt: source.createdAt }], runs, now).length > 0;
}

function runProblems(source: HomeSource, now: number): string[] {
  const { lastRun } = source;
  // A connection read only by hand is not expected to have loaded; only a load that failed is news.
  if (!source.isScheduled) {
    const ended = lastRun && endedText(lastRun, now);
    return ended ? [withError(ended, lastRun.errorText)] : [];
  }
  if (lastRun === null) return ["vēl nav bijusi ielāde"];
  const ended = endedText(lastRun, now);
  const problems: string[] = [];
  if (ended !== null) problems.push(withError(ended, lastRun.errorText));
  // One failure is already told by the last run's own line; an interrupted run is not counted among the failures.
  const toldByLastRun = ended !== null && statusLabel(lastRun, { now }) !== INTERRUPTED_RUN_LABEL ? 1 : 0;
  if (source.failedInARow > toldByLastRun) problems.push(`neveiksmes pēc kārtas: ${failedText(source.failedInARow)}`);
  if (problems.length === 0 && source.lastSuccessAt === null) problems.push("vēl nav bijusi sekmīga ielāde");
  // The same rule as the warning «bez sekmīgas ielādes» above, so the line never says all is well beside it.
  if (problems.length === 0 && isStale(source, now)) problems.push(`nav sekmīgas ielādes kopš ${formatRunShort(source.lastSuccessAt!)}`);
  return problems;
}

function problemsOf(source: HomeSource, now: number): string[] {
  return [
    ...(source.isUnfinished ? ["pieslēgšana nav pabeigta"] : []),
    ...runProblems(source, now),
    ...(source.openQuestions > 0 ? [`atvērti jautājumi: ${source.openQuestions}`] : []),
  ];
}

/** A whole load's own failure: a crash, or a run cut off. A partial or failed whole load without its own text is the sum
 *  of its connections' rows, which are judged on their own (a later check may have put them right). */
function runFailure(run: RunRow | null, now: number): string | null {
  if (run === null) return null;
  const ended = endedText(run, now);
  if (ended === null) return null;
  if (statusLabel(run, { now }) === INTERRUPTED_RUN_LABEL) return ended;
  return run.errorText ? withError(ended, runErrorText(run.errorText)) : null;
}

/**
 * `sources`: the enabled connections, automatic and manual. `openQuestions`: all of them, also those of a connection
 * with no line. `lastWholeRun`: the latest whole load (Palaist ielādi / the schedule), or null.
 */
export function summarizeLoading(
  sources: readonly HomeSource[], openQuestions: number, lastWholeRun: RunRow | null, now: number = Date.now(),
): LoadingSummary {
  const attention = sources.flatMap((source) => {
    const problems = problemsOf(source, now);
    const label = source.isScheduled ? source.label : `${source.label} · ${MANUAL_LABEL}`;
    return problems.length === 0 ? [] : [{ id: source.id, entryId: source.entryId, label, problems }];
  });
  const automatic = sources.filter((source) => source.isScheduled);
  const started = [
    ...automatic.flatMap((source) => (source.lastRun ? [source.lastRun.startedAt] : [])),
    ...(lastWholeRun ? [lastWholeRun.startedAt] : []),
  ];
  const lastAt = started.length > 0 ? Math.max(...started) : null;
  const run = runFailure(lastWholeRun, now);
  let state = "viss kārtībā";
  if (automatic.length > 0 && lastAt === null) state = "vēl nav bijusi";
  else if (attention.length > 0 || openQuestions > 0 || run !== null) state = "vajag uzmanību";
  else if (automatic.length === 0) state = "nav automātisku avotu";
  return { state, lastAt, run, attention };
}
