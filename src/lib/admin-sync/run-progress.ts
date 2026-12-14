// Where a run and each of its connections stand, for the run's page while it goes on: from the rows of the run and,
// for what it is doing at this moment, from the record the server keeps in memory (sync/run/live-progress.ts). Pure.
import { formatRunTime } from "@/lib/admin-sync/run-format";
import { formatDate } from "@/lib/date-display";
import { POLITE_DELAY_SECONDS, WRITE_RIGHT_MS } from "@/lib/sync/run/limits";
import type { LiveProgress } from "@/lib/sync/run/live-progress";

export type ProgressState =
  | "waiting" | "list" | "listRead" | "protocols" | "protocolsWaiting" | "read" | "unknown"
  | "done" | "partial" | "error" | "skipped";

export const PROGRESS_LABELS: Readonly<Record<ProgressState, string>> = {
  waiting: "gaida", list: "lasa sarakstu", listRead: "saraksts nolasīts, gaida", protocols: "lasa protokolus",
  protocolsWaiting: "saraksts nolasīts, protokoli gaida", read: "nolasīts, gaida ierakstīšanu", unknown: "notiek",
  done: "gatavs", partial: "gatavs daļēji", error: "kļūda", skipped: "netika lasīts",
};

/** After a restart the run holds its right to write until it runs out; only then can a load be started again. */
export const unknownProgressText = (startedAt: number) =>
  `Ielādes gaita nav zināma (serveris, iespējams, pārstartēts). Lapa atjaunojas pati. Ja ielāde nebeidzas, to varēs atkārtot pēc ${formatRunTime(startedAt + WRITE_RIGHT_MS)}.`;

type SourceRow = { sourceId: number | null; status: string };

function goingState(sourceId: number, live: LiveProgress | null): ProgressState {
  if (!live) return "unknown";
  const source = live.sources.find((candidate) => candidate.sourceId === sourceId);
  if (!source) return "waiting";
  const current = live.current?.sourceId === sourceId;
  if (live.step === "lists") return source.listRead ? "listRead" : current ? "list" : "waiting";
  if (live.step === "writing" || source.protocolsRead >= source.protocols) return "read";
  return current ? "protocols" : "protocolsWaiting";
}

/**
 * `planned`: the connections the run was started for (the page's address carries them; none when opened from the
 * history). `going`: the run is still at work; `live`: what the server knows about it now.
 */
export function runProgress<Row extends SourceRow>(
  planned: readonly number[], rows: readonly Row[], going: boolean, live: LiveProgress | null = null,
): { sourceId: number; state: ProgressState; row: Row | null; label: string }[] {
  const ids = [...new Set([...planned, ...rows.flatMap((row) => (row.sourceId === null ? [] : [row.sourceId]))])].sort((a, b) => a - b);
  return ids.map((sourceId) => {
    const row = rows.find((candidate) => candidate.sourceId === sourceId) ?? null;
    const state = ((): ProgressState => {
      if (row?.status === "success") return "done";
      if (row?.status === "partial") return "partial";
      if (row?.status === "error") return "error";
      if (!row) return going ? "waiting" : "skipped";
      return going ? goingState(sourceId, live) : "error";
    })();
    const source = live?.sources.find((candidate) => candidate.sourceId === sourceId);
    const count = state === "protocols" && source ? ` (${source.protocolsRead} no ${source.protocols})` : "";
    return { sourceId, state, row, label: `${PROGRESS_LABELS[state]}${count}` };
  });
}

export type RunStage = {
  step: string;
  /** What is being read at this moment. */
  current: string | null;
  /** Only while protocols are read: every page still to come has been counted by then. */
  percent: number | null;
  remaining: string | null;
};

/** The head of a running run's page. */
export function runStage(live: LiveProgress, nameOf: (sourceId: number) => string): RunStage {
  const { current } = live;
  const currentText = current === null ? null
    : current.kind === "list"
      ? `Tagad: ${nameOf(current.sourceId)}, saraksta lapa ${current.page}${current.pages === null ? "" : ` no ${current.pages}`}`
      : `Tagad: protokols „${current.game}”, ${formatDate(current.date)}`;
  if (live.step === "lists") {
    const read = live.sources.filter((source) => source.listRead).length;
    const step = live.sources.length === 0 ? "Sagatavo avotus" : `Solis 1 no 3: saraksti — nolasīti ${read} no ${live.sources.length}`;
    return { step, current: currentText, percent: null, remaining: null };
  }
  if (live.step === "writing") return { step: "Solis 3 no 3: ieraksta datubāzē", current: null, percent: null, remaining: null };
  const total = live.sources.reduce((sum, source) => sum + source.protocols, 0);
  const read = live.sources.reduce((sum, source) => sum + source.protocolsRead, 0);
  const percent = total === 0 ? null : Math.floor((read / total) * 100);
  return {
    step: `Solis 2 no 3: protokoli — ${read} no ${total}${percent === null ? "" : ` (${percent} %)`}`,
    current: currentText, percent,
    // "At least": a page that fails is tried again and takes longer.
    remaining: total === read ? null : `Atlicis vismaz ~${(total - read) * POLITE_DELAY_SECONDS} s`,
  };
}
