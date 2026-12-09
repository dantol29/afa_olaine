import "server-only";

import { and, eq } from "drizzle-orm";

import { db } from "@/db/client";
import { players, teamRosters } from "@/db/schema";
import { AdminInputError, saveAsAdmin, type SaveResult } from "@/lib/admin-content-write";
import { parseImportText, parseRosterImportSubmission } from "@/lib/admin-input/roster-import";
import { noteWithApproximateDate } from "@/lib/preview/person-match";
import { readMatchablePlayers } from "@/lib/preview/player-snapshot";
import {
  buildRosterPlan, previewLines, resolvePlan, type ResolvedRow, type RosterPlan, type RosterScope, type RosterSnapshot, type RowOrigin,
} from "@/lib/preview/roster-plan";
import type { AuditWriter } from "@/lib/write/audit-write";
import type { Executor } from "@/lib/write/table-keys";

import { requireTeamSeason } from "./roster-writes";

// "Importēt sarakstu" on Komandas → Sastāvs, kept apart from the Server Actions so tests can run it. The preview is
// built from the pasted text and the database and handed to the browser; nothing of it is stored (no question rows:
// pasted text has no connection to leave questions for). The save gets the same text back with the admin's answers
// and the row versions the admin saw, rebuilds the plan inside one write transaction and writes only when every
// version still matches and every row is answered. It changes only this team's roster for this season and creates
// the new players (hidden, as the admin typed them); players found on file are not changed. Everything is written
// as the admin.

type AfterCommit = () => void | Promise<void>;

/** Pasted text: the admin's own input, written as the admin. */
const ORIGIN: RowOrigin = { kind: "paste" };

export type RosterImportCounts = { createdPlayers: number; added: number; changed: number; unchanged: number };
export type RosterImportResult = SaveResult<RosterImportCounts> | { stale: { plan: RosterPlan; staleKeys: string[] } };

/** Who writes the rows of one origin. The admin's input is the admin's; a row from a connection gets its own writer. */
type WriterForOrigin = (origin: RowOrigin) => AuditWriter;

class PreviewStaleError extends Error {
  constructor(readonly plan: RosterPlan, readonly staleKeys: string[]) {
    super("The preview basis has changed.");
    this.name = "PreviewStaleError";
  }
}

async function readRosterSnapshot(executor: Executor, scope: RosterScope): Promise<RosterSnapshot> {
  const rosterRows = await executor.select({
    id: teamRosters.id, playerId: teamRosters.playerId, number: teamRosters.number, position: teamRosters.position, hasLeft: teamRosters.hasLeft,
  }).from(teamRosters).where(and(eq(teamRosters.teamId, scope.teamId), eq(teamRosters.seasonId, scope.seasonId)));
  return { players: await readMatchablePlayers(executor), rosterRows };
}

async function buildPlan(executor: Executor, scope: RosterScope, text: string): Promise<RosterPlan> {
  await requireTeamSeason(executor, scope.teamId, scope.seasonId);
  const lines = previewLines(text);
  if (lines.length === 0) throw new AdminInputError("Sarakstā nav atrasts neviens vārds.");
  return buildRosterPlan(scope, lines, await readRosterSnapshot(executor, scope), ORIGIN);
}

/** "Pārbaudīt": the plan of the pasted text. Reads only. */
export async function previewRosterImport(teamId: number, seasonId: number, rawText: unknown): Promise<SaveResult<RosterPlan>> {
  const parsed = parseImportText(rawText);
  if ("error" in parsed) return parsed;
  try {
    return { ok: await buildPlan(db, { teamId, seasonId }, parsed.text) };
  } catch (error) {
    if (error instanceof AdminInputError) return { error: error.message };
    throw error;
  }
}

async function applyRosterRows(rows: readonly ResolvedRow[], plan: RosterPlan, writerFor: WriterForOrigin): Promise<RosterImportCounts> {
  const counts: RosterImportCounts = { createdPlayers: 0, added: 0, changed: 0, unchanged: 0 };
  const { teamId, seasonId } = plan.scope;
  for (const { row, person, change } of rows) {
    const writer = writerFor(row.origin);
    let playerId: number;
    if (person.kind === "player") {
      playerId = person.playerId;
    } else {
      const created = await writer.insert(players, {
        name: person.name,
        birthdate: person.birthdate,
        adminNote: noteWithApproximateDate(null, person.approximateDate),
        status: person.status,
        isVisible: false,
        createdAt: Date.now(),
      });
      playerId = created.id;
      counts.createdPlayers += 1;
    }
    if (change.kind === "add") {
      await writer.insert(teamRosters, { playerId, teamId, seasonId, number: change.after.number, position: change.after.position, createdAt: Date.now() });
      counts.added += 1;
    } else if (change.kind === "update") {
      await writer.update(teamRosters, { id: plan.rosterRows[playerId].id }, change.after);
      counts.changed += 1;
    } else {
      counts.unchanged += 1;
    }
  }
  return counts;
}

/** "Saglabāt": all or nothing. A row whose basis changed since the preview comes back "novecojis" with a fresh plan. */
export async function saveRosterImport(teamId: number, seasonId: number, raw: unknown, afterCommit: AfterCommit): Promise<RosterImportResult> {
  const parsed = parseRosterImportSubmission(raw);
  if ("error" in parsed) return parsed;
  const { text, answers, versions } = parsed.submission;
  try {
    return await saveAsAdmin([], afterCommit, async (writer) => {
      const plan = await buildPlan(writer.tx, { teamId, seasonId }, text);
      const staleKeys = plan.rows.filter((row) => versions[row.key] !== row.version).map((row) => row.key);
      if (staleKeys.length > 0) throw new PreviewStaleError(plan, staleKeys);
      const resolved = resolvePlan(plan, answers);
      if ("error" in resolved) throw new AdminInputError(resolved.error);
      return applyRosterRows(resolved.ok, plan, () => writer);
    });
  } catch (error) {
    if (error instanceof PreviewStaleError) return { stale: { plan: error.plan, staleKeys: error.staleKeys } };
    throw error;
  }
}
