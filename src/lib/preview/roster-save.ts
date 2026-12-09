import "server-only";

import { db } from "@/db/client";
import { players } from "@/db/schema";
import { AdminInputError, saveAsAdmin, type SaveResult } from "@/lib/admin-content-write";
import { noteWithApproximateDate } from "@/lib/preview/person-match";
import { readMatchablePlayers } from "@/lib/preview/player-snapshot";
import {
  type Answers, buildRosterPlan, type PreviewLine, type PreviewSaveCounts, type PreviewSaveResult, resolvePlan, type ResolvedRow,
  type RosterFields, type RosterPlan, type RosterRowState, type RosterScope, type RowOrigin,
} from "@/lib/preview/roster-plan";
import type { AuditWriter } from "@/lib/write/audit-write";
import type { Executor } from "@/lib/write/table-keys";

// Building and saving the offline preview of a roster typed or pasted by the admin, whichever roster it fills: a club
// team's season roster ("Importēt sarakstu") or an entry's roster ("Ielīmēt tekstu", "Pievienot manuāli"). Nothing of
// the preview is stored and no question rows are left: such input has no connection to leave them for, so the admin
// answers every "Kas tas ir?" first. The save rebuilds the plan from the database inside one write transaction and
// writes only when every row's version still matches what the admin saw and every row is answered. Everything is
// written as the admin: the new players (hidden, as the admin typed them) and the roster rows. Players found on file
// are not changed.

type AfterCommit = () => void | Promise<void>;

/** The roster a preview fills: how its rows are read, added and changed. */
export type RosterTarget = {
  scope: RosterScope;
  /** Refuses (AdminInputError) when the roster's owner is gone or does not fit. */
  requireOwner: (executor: Executor) => Promise<void>;
  readRows: (executor: Executor) => Promise<RosterRowState[]>;
  addRow: (writer: AuditWriter, playerId: number, fields: RosterFields) => Promise<void>;
  updateRow: (writer: AuditWriter, row: RosterRowState, fields: RosterFields) => Promise<void>;
};

/** Who writes the rows of one origin. The admin's input is the admin's; a row from a connection gets its own writer. */
type WriterForOrigin = (origin: RowOrigin) => AuditWriter;

class PreviewStaleError extends Error {
  constructor(readonly plan: RosterPlan, readonly staleKeys: string[]) {
    super("The preview basis has changed.");
    this.name = "PreviewStaleError";
  }
}

async function buildPlan(executor: Executor, target: RosterTarget, lines: readonly PreviewLine[], origin: RowOrigin): Promise<RosterPlan> {
  await target.requireOwner(executor);
  if (lines.length === 0) throw new AdminInputError("Sarakstā nav atrasts neviens vārds.");
  // One after the other: inside a transaction both reads go through the same connection.
  const rosterRows = await target.readRows(executor);
  return buildRosterPlan(target.scope, lines, { players: await readMatchablePlayers(executor), rosterRows }, origin);
}

/** "Pārbaudīt": the plan of the input. Reads only. */
export async function previewRoster(target: RosterTarget, lines: readonly PreviewLine[], origin: RowOrigin): Promise<SaveResult<RosterPlan>> {
  try {
    return { ok: await buildPlan(db, target, lines, origin) };
  } catch (error) {
    if (error instanceof AdminInputError) return { error: error.message };
    throw error;
  }
}

/** Rows whose version differs from the one the admin saw: the basis of their answer has changed. */
export function staleRowKeys(plan: RosterPlan, versions: Readonly<Record<string, string>>): string[] {
  return plan.rows.filter((row) => versions[row.key] !== row.version).map((row) => row.key);
}

/** A new player answered in the preview: hidden until the admin shows them, the approximate date marked in the note. */
export async function createPreviewPlayer(
  writer: AuditWriter,
  person: { name: string; birthdate: string; status: (typeof players.$inferInsert)["status"]; approximateDate: boolean },
): Promise<number> {
  const created = await writer.insert(players, {
    name: person.name,
    birthdate: person.birthdate,
    adminNote: noteWithApproximateDate(null, person.approximateDate),
    status: person.status,
    isVisible: false,
    createdAt: Date.now(),
  });
  return created.id;
}

async function applyRosterRows(rows: readonly ResolvedRow[], plan: RosterPlan, target: RosterTarget, writerFor: WriterForOrigin): Promise<PreviewSaveCounts> {
  const counts: PreviewSaveCounts = { createdPlayers: 0, added: 0, changed: 0, unchanged: 0 };
  for (const { row, person, change } of rows) {
    const writer = writerFor(row.origin);
    let playerId: number;
    if (person.kind === "player") {
      playerId = person.playerId;
    } else {
      playerId = await createPreviewPlayer(writer, person);
      counts.createdPlayers += 1;
    }
    if (change.kind === "add") {
      await target.addRow(writer, playerId, change.after);
      counts.added += 1;
    } else if (change.kind === "update") {
      await target.updateRow(writer, plan.rosterRows[playerId], change.after);
      counts.changed += 1;
    } else {
      counts.unchanged += 1;
    }
  }
  return counts;
}

/** "Saglabāt": all or nothing. A row whose basis changed since the preview comes back "novecojis" with a fresh plan. */
export async function saveRosterPreview(input: {
  target: RosterTarget;
  lines: readonly PreviewLine[];
  origin: RowOrigin;
  answers: Answers;
  versions: Readonly<Record<string, string>>;
  afterCommit: AfterCommit;
}): Promise<PreviewSaveResult> {
  const { target, lines, origin, answers, versions, afterCommit } = input;
  try {
    return await saveAsAdmin([], afterCommit, async (writer) => {
      const plan = await buildPlan(writer.tx, target, lines, origin);
      const staleKeys = staleRowKeys(plan, versions);
      if (staleKeys.length > 0) throw new PreviewStaleError(plan, staleKeys);
      const resolved = resolvePlan(plan, answers);
      if ("error" in resolved) throw new AdminInputError(resolved.error);
      return applyRosterRows(resolved.ok, plan, target, () => writer);
    });
  } catch (error) {
    if (error instanceof PreviewStaleError) return { stale: { plan: error.plan, staleKeys: error.staleKeys } };
    throw error;
  }
}
