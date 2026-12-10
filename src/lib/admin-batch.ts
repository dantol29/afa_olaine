import "server-only";

import { AdminInputError, BatchRefusedError, saveAsAdmin, type StoredUpload } from "@/lib/admin-content-write";
import { ORDER_FIELD, type OrderedRow, orderVersion, TOUCHED_FIELD } from "@/lib/admin-batch-fields";
import type { AuditWriter } from "@/lib/write/audit-write";

// One save of a table tab: everything in one transaction or nothing. The order is versions, deletions, edits, new rows,
// so "remove a player and add him again" passes the unique keys. A refused row is noted under its key and the others
// are still checked, so the admin sees every error at once; then the whole transaction rolls back. Going on after a
// refusal is safe because nothing of it can be committed. Only the keys listed as touched or marked for deletion are
// read from the request: an unchanged row is never written, so it does not count as the admin's own edit.

const STALE_ROW_TEXT = "Šo rindu kopš atvēršanas mainīja vai dzēsa (piem., ielāde). Atsauciet tās labojumu vai pārlādējiet lapu.";
const ORDER_CHANGED_TEXT = "Saraksts mainījies; pārlādējiet lapu.";
const BAD_DATA_TEXT = "Nederīgi dati. Pārlādējiet lapu.";

type RowRef = { kind: string; id: number; key: string; version: string };
export type BatchOps = {
  removed: RowRef[];
  updated: (RowRef & { data: FormData })[];
  added: { kind: string; key: string; data: FormData }[];
  /** The fingerprint of the rows shown, sent when their order changed. */
  order: string | null;
};

/** One kind of row of a tab. Every check of a write is made before it, as an AdminInputError. */
export type RowHandlers = {
  /** The version of the row as it is now; null when it is gone or belongs elsewhere. */
  readVersion: (id: number) => Promise<string | null>;
  remove: (id: number) => Promise<void>;
  update: (id: number, data: FormData) => Promise<void>;
  /** Left out where the tab adds nothing. Returns the new row's number. */
  add?: (data: FormData) => Promise<number>;
};

export type BatchSaved = { removed: number; updated: number; added: number; /** New rows' numbers by their temporary keys. */ ids: Record<string, number> };
export type BatchSaveResult = { ok: BatchSaved } | { error: string; rowErrors?: Record<string, string> };

/** The fields of one row, without their prefix; files stay files. */
function fieldsOf(formData: FormData, prefix: string): FormData {
  const row = new FormData();
  for (const [name, value] of formData.entries()) if (name.startsWith(prefix)) row.append(name.slice(prefix.length), value);
  return row;
}

export function parseBatch(formData: FormData, kinds: readonly string[]): BatchOps | null {
  const existing = new RegExp(`^(${kinds.join("|")})([1-9][0-9]*)$`);
  const ops: BatchOps = { removed: [], updated: [], added: [], order: null };
  const ref = (key: string): RowRef | null => {
    const match = existing.exec(key);
    const version = formData.get(`v:${key}`);
    return match && typeof version === "string" ? { kind: match[1], id: Number(match[2]), key, version } : null;
  };

  const removed = new Set([...formData.keys()].filter((name) => name.startsWith("d:")).map((name) => name.slice(2)));
  for (const key of removed) {
    const row = ref(key);
    if (!row) return null;
    ops.removed.push(row);
  }
  for (const key of new Set(formData.getAll(TOUCHED_FIELD).map(String))) {
    // A row marked for deletion is deleted, whatever was typed into it before.
    if (removed.has(key)) continue;
    const row = ref(key);
    if (!row) return null;
    ops.updated.push({ ...row, data: fieldsOf(formData, `u:${key}:`) });
  }

  const drafts = new Map<string, { kind: string; number: number }>();
  for (const name of formData.keys()) {
    if (!name.startsWith("n:")) continue;
    const [, kind, key] = name.split(":");
    const match = /^new-([1-9][0-9]*)$/.exec(key ?? "");
    if (!kinds.includes(kind) || !match) return null;
    drafts.set(key, { kind, number: Number(match[1]) });
  }
  ops.added = [...drafts].sort(([, a], [, b]) => a.number - b.number)
    .map(([key, { kind }]) => ({ kind, key, data: fieldsOf(formData, `n:${kind}:${key}:`) }));

  const order = formData.get(ORDER_FIELD);
  ops.order = typeof order === "string" ? order : null;
  return ops;
}

function refusalText(rows: number): string {
  // Latvian: 1, 21, 31… take the singular, 11 does not.
  const isSingular = rows % 10 === 1 && rows % 100 !== 11;
  return `Nekas nav saglabāts: ${rows} ${isSingular ? "rindā ir kļūda" : "rindās ir kļūdas"}.`;
}

async function runBatch(
  ops: BatchOps, handlers: Record<string, RowHandlers>, readOrder: (() => Promise<OrderedRow[]>) | undefined,
): Promise<BatchSaved> {
  const errors: Record<string, string> = {};
  const attempt = async (key: string, work: () => Promise<void>) => {
    if (errors[key]) return;
    try {
      await work();
    } catch (error) {
      if (!(error instanceof AdminInputError)) throw error;
      errors[key] = error.message;
    }
  };

  for (const row of [...ops.removed, ...ops.updated]) {
    if (await handlers[row.kind].readVersion(row.id) !== row.version) errors[row.key] = STALE_ROW_TEXT;
  }
  // New numbers for an order that is no longer the one shown would land on the wrong rows.
  if (ops.order !== null && readOrder && ops.order !== orderVersion(await readOrder())) {
    throw new BatchRefusedError(errors, ORDER_CHANGED_TEXT);
  }

  const ids: Record<string, number> = {};
  for (const row of ops.removed) await attempt(row.key, () => handlers[row.kind].remove(row.id));
  for (const row of ops.updated) await attempt(row.key, () => handlers[row.kind].update(row.id, row.data));
  for (const row of ops.added) {
    await attempt(row.key, async () => {
      const { add } = handlers[row.kind];
      if (!add) throw new AdminInputError(BAD_DATA_TEXT);
      ids[row.key] = await add(row.data);
    });
  }

  const refused = Object.keys(errors).length;
  if (refused > 0) throw new BatchRefusedError(errors, refusalText(refused));
  return { removed: ops.removed.length, updated: ops.updated.length, added: ops.added.length, ids };
}

/**
 * Runs the request of a tab as one admin write. `prepare` checks what the whole tab belongs to (a game, an entry) and
 * gives the handlers of its kinds of rows. `uploads` are the files already stored for it, removed if it is refused.
 */
export async function saveBatch(
  formData: FormData, kinds: readonly string[], afterCommit: () => void | Promise<void>,
  prepare: (writer: AuditWriter) => Promise<{ rows: Record<string, RowHandlers>; readOrder?: () => Promise<OrderedRow[]> }>,
  uploads: readonly StoredUpload[] = [],
): Promise<BatchSaveResult> {
  const ops = parseBatch(formData, kinds);
  if (!ops) return { error: BAD_DATA_TEXT };
  return saveAsAdmin(uploads, afterCommit, async (writer) => {
    const { rows, readOrder } = await prepare(writer);
    return runBatch(ops, rows, readOrder);
  });
}
