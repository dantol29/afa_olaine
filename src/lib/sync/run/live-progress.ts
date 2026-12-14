import { failureName } from "@/lib/failure-name";

// What a running run is reading now, for its page. Kept in the server's memory only: after a restart nothing is known
// and the page says so. It lives in globalThis because the background work of a run and the page that shows it may be
// given two copies of this module by the bundler.

export type SourceProgress = { sourceId: number; listRead: boolean; protocols: number; protocolsRead: number };

export type CurrentRead =
  /** A page of a games list; `pages` is unknown until the first page is read. */
  | { kind: "list"; sourceId: number; page: number; pages: number | null }
  | { kind: "protocol"; sourceId: number; game: string; date: string };

export type LiveProgress = {
  step: "lists" | "protocols" | "writing";
  /** The connections of the run in the order they are read. */
  sources: SourceProgress[];
  current: CurrentRead | null;
};

const holder = globalThis as typeof globalThis & { afaSyncProgress?: Map<number, LiveProgress> };
const store = () => (holder.afaSyncProgress ??= new Map());

// «Saglabāt» of a check reads the source again before its run exists; a page reloaded in that gap has to know.
const saves = globalThis as typeof globalThis & { afaSyncSaves?: Map<number, number> };
const saving = () => (saves.afaSyncSaves ??= new Map());

/** Marks a save of one connection as being prepared; the returned function takes the mark back. */
export function beginSave(sourceId: number): () => void {
  saving().set(sourceId, (saving().get(sourceId) ?? 0) + 1);
  return () => {
    const left = (saving().get(sourceId) ?? 1) - 1;
    if (left > 0) saving().set(sourceId, left);
    else saving().delete(sourceId);
  };
}

export const isSaving = (sourceId: number): boolean => saving().has(sourceId);

// Why the last save of a connection started no run. The browser that waited is told in the answer; one that was
// reloaded meanwhile reads it here, once.
const refusals = globalThis as typeof globalThis & { afaSyncRefusals?: Map<number, { reason: string; at: number }> };
const refused = () => (refusals.afaSyncRefusals ??= new Map());
const REFUSAL_KEPT_MS = 10 * 60 * 1000;

/** `reason` null: the save started its run, so there is nothing to tell. */
export function keepSaveRefusal(sourceId: number, reason: string | null, now: number = Date.now()): void {
  if (reason === null) refused().delete(sourceId);
  else refused().set(sourceId, { reason, at: now });
}

export function takeSaveRefusal(sourceId: number, now: number = Date.now()): string | null {
  const kept = refused().get(sourceId);
  refused().delete(sourceId);
  return kept && now - kept.at < REFUSAL_KEPT_MS ? kept.reason : null;
}

export function startProgress(runId: number): void {
  store().set(runId, { step: "lists", sources: [], current: null });
}

/** Changes the record of a run; nothing when there is none (a run not started through startSyncRun). */
export function updateProgress(runId: number, change: (progress: LiveProgress) => void): void {
  const progress = store().get(runId);
  if (!progress) return;
  // Only the display: a fault in it must not stop the run that reports it.
  try {
    change(progress);
  } catch (error) {
    console.error("Sync progress was not updated", { runId, failure: failureName(error) });
  }
}

export function readProgress(runId: number): LiveProgress | null {
  const progress = store().get(runId);
  return progress ? structuredClone(progress) : null;
}

export function endProgress(runId: number): void {
  store().delete(runId);
}
