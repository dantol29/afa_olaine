// Where each connection of a run stands, for the run's page while it goes on. A run reads the lists one connection
// after another and writes only when all are read, so a row still "running" with a later one after it has been read
// and waits for the writing. Pure.

export type ProgressState = "waiting" | "reading" | "read" | "done" | "partial" | "error" | "skipped";

export const PROGRESS_LABELS: Readonly<Record<ProgressState, string>> = {
  waiting: "gaida", reading: "lasa", read: "nolasīts, gaida ierakstīšanu", done: "gatavs", partial: "gatavs daļēji", error: "kļūda",
  skipped: "netika lasīts",
};

type SourceRow = { sourceId: number | null; status: string };

/**
 * `planned`: the connections the run was started for (the page's address carries them; none when opened from the
 * history). `going`: the run is still at work. Rows come in the order the connections are read.
 */
export function runProgress<Row extends SourceRow>(
  planned: readonly number[], rows: readonly Row[], going: boolean,
): { sourceId: number; state: ProgressState; row: Row | null }[] {
  const ids = [...new Set([...planned, ...rows.flatMap((row) => (row.sourceId === null ? [] : [row.sourceId]))])].sort((a, b) => a - b);
  const last = rows.at(-1)?.sourceId;
  return ids.map((sourceId) => {
    const row = rows.find((candidate) => candidate.sourceId === sourceId) ?? null;
    if (!row) return { sourceId, state: going ? "waiting" : "skipped", row };
    if (row.status === "success") return { sourceId, state: "done", row };
    if (row.status === "partial") return { sourceId, state: "partial", row };
    if (row.status === "error" || !going) return { sourceId, state: "error", row };
    return { sourceId, state: sourceId === last ? "reading" : "read", row };
  });
}
