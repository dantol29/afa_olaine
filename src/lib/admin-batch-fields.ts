// The fields of a table tab that collects edits and saves them at once (a roster, a protocol, roles): how they are
// named, what counts as a change and how rows are ordered. Used by the browser (components/admin/collected-editor.tsx)
// and the server (lib/admin-batch.ts), so it has no server or DOM imports.
//
// A row key is the kind letter and the record number ("r12"); a new row has a temporary key ("new-2"), unique across
// the kinds of one tab, so an error can be shown at the row it belongs to.
import type { ChangeLine } from "@/components/admin/confirm-dialog";
import type { FieldChange } from "@/components/admin/form-changes";
import { versionOf } from "@/lib/preview/version";

/** Keys of the existing rows with changes; the server writes only these. */
export const TOUCHED_FIELD = "touched";
/** The fingerprint of the rows and their places (orderVersion), sent when their order changed. */
export const ORDER_FIELD = "ids";

/** All new photos of one save together; below the server's request limit (next.config.ts), with room for the fields. */
export const MAX_BATCH_UPLOAD_BYTES = 5 * 1024 * 1024;
export const UPLOAD_LIMIT_TEXT = "Fotoattēli kopā pārsniedz 5 MB — saglabājiet pa daļām";

export const rowField = (key: string, field: string) => `u:${key}:${field}`;
/** The version of the row as it was shown. */
export const versionField = (key: string) => `v:${key}`;
export const removeField = (key: string) => `d:${key}`;
export const draftField = (kind: string, key: string, field: string) => `n:${kind}:${key}:${field}`;

export type BatchResult = { message?: string; error?: string; rowErrors?: Record<string, string> } | undefined;

export type Draft = {
  /** The kind letter of the row. */
  kind: string;
  key: string;
  /** Names the row in the window and beside an error. */
  label: string;
  /** What is added, in the window. */
  summary: string;
  /** The fields of the add form. */
  values: Record<string, string>;
};

/**
 * Names of the rows of a table as the window says them, by record number. Namesakes are told apart by the hint (a
 * birthdate), or by their place when that does not differ; otherwise the window could not say which row changes.
 */
export function rowNames(rows: readonly { id: number; name: string; hint?: string }[]): Map<number, string> {
  const count = (values: string[]) => values.reduce((seen, value) => seen.set(value, (seen.get(value) ?? 0) + 1), new Map<string, number>());
  const names = count(rows.map((row) => row.name));
  const hinted = rows.map((row) => (names.get(row.name)! > 1 && row.hint ? `${row.name} (${row.hint})` : row.name));
  const repeated = count(hinted);
  return new Map(rows.map((row, index) => [row.id, repeated.get(hinted[index])! > 1 ? `${hinted[index]} (№ ${index + 1})` : hinted[index]]));
}

/** A row of an ordered list and its stored place. */
export type OrderedRow = { id: number; place: number | null };

/** Which rows there are and where each stands: a row added, deleted or renumbered since changes it. */
export const orderVersion = (rows: readonly OrderedRow[]) => versionOf([...rows].sort((a, b) => a.id - b.id).map((row) => [row.id, row.place]));

/** The keys with `key` one place higher or lower; unchanged at either end. */
export function movedKeys(keys: readonly string[], key: string, direction: "up" | "down"): string[] {
  const next = [...keys];
  const index = next.indexOf(key);
  const target = direction === "up" ? index - 1 : index + 1;
  if (index < 0 || target < 0 || target >= next.length) return next;
  [next[index], next[target]] = [next[target], next[index]];
  return next;
}

/** The shown order: the moved one, with rows it does not know (added since) at the end. */
export function shownOrder(moved: readonly string[] | null, keys: readonly string[]): string[] {
  if (moved === null) return [...keys];
  const kept = moved.filter((key) => keys.includes(key));
  return [...kept, ...keys.filter((key) => !kept.includes(key))];
}

export type BatchSummary = {
  /** "Kas mainīsies", grouped by row. */
  lines: ChangeLine[];
  /** Rows with a change: the number on the button. */
  count: number;
  /** The existing rows among them that are edited: the ones marked in the table. */
  edited: Set<string>;
  /** Existing rows to send, each with the fields that changed. */
  touched: Map<string, Set<string>>;
  /** Bytes of the newly chosen files. */
  uploadBytes: number;
  /** Row key to the name shown for it. */
  labels: Record<string, string>;
};

/**
 * What a tab would save. `changes` are the differences of its fields against how it opened; `removed` maps a row marked
 * for deletion to its name. A renumbering that leaves a row where it was is sent but not listed.
 */
export function summarizeBatch(
  changes: readonly FieldChange[], drafts: readonly Draft[], removed: ReadonlyMap<string, string>, orderFields: readonly string[] = [],
): BatchSummary {
  const lines: ChangeLine[] = [];
  const touched = new Map<string, Set<string>>();
  const counted = new Set<string>();
  const labels: Record<string, string> = {};
  let uploadBytes = 0;
  for (const change of changes) {
    const [prefix, key, field] = change.name.split(":");
    if (prefix !== "u" || removed.has(key)) continue;
    touched.set(key, (touched.get(key) ?? new Set()).add(field));
    if (change.group) labels[key] = change.group;
    if (field === "photo") for (const file of change.values) uploadBytes += Number(file.slice(file.lastIndexOf(":") + 1));
    if (!change.listed || (orderFields.includes(field) && change.before === change.after)) continue;
    lines.push({ group: change.group, label: change.label, before: change.before, after: change.after });
    counted.add(key);
  }
  for (const [key, label] of removed) {
    labels[key] = label;
    lines.push({ group: label, label: "Darbība", before: "", after: "Dzēst" });
  }
  for (const draft of drafts) {
    labels[draft.key] = draft.label;
    lines.push({ group: `+ ${draft.label}`, label: "Jauns", before: "", after: draft.summary });
  }
  return { lines, count: counted.size + removed.size + drafts.length, edited: counted, touched, uploadBytes, labels };
}

/**
 * Leaves in `data` only what the server must write: the fields of changed rows, for a row that only moved just its
 * place, and the versions of changed and deleted rows. An unchanged row is not sent, so it cannot be written.
 */
export function keepChangedRows(
  data: FormData, summary: Pick<BatchSummary, "touched">, removed: ReadonlyMap<string, string>, orderFields: readonly string[] = [],
): FormData {
  for (const name of [...new Set(data.keys())]) {
    const [prefix, key, field] = name.split(":");
    const fields = summary.touched.get(key);
    if (prefix === "v" && !fields && !removed.has(key)) data.delete(name);
    if (prefix === "u" && (!fields || ([...fields].every((changed) => orderFields.includes(changed)) && !orderFields.includes(field)))) {
      data.delete(name);
    }
  }
  for (const key of summary.touched.keys()) data.append(TOUCHED_FIELD, key);
  return data;
}
