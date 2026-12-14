import "server-only";

import { and, eq } from "drizzle-orm";

import { teamRosters } from "@/db/schema";
import type { SaveResult } from "@/lib/admin-content-write";
import { parseImportText, parseRosterImportSubmission, parseSurnameFirst } from "@/lib/admin-input/roster-import";
import { type PreviewSaveResult, previewLines, type RosterPlan, type RowOrigin } from "@/lib/preview/roster-plan";
import { previewRoster, type RosterTarget, saveRosterPreview } from "@/lib/preview/roster-save";
import type { AdminWrite } from "@/lib/write/audit-write";

import { requireTeamSeason } from "./roster-writes";

// "Importēt sarakstu" on Komandas → Sastāvs, kept apart from the Server Actions so tests can run it. The shared
// preview (src/lib/preview/roster-save.ts) does the work; this file says which roster it fills: this team's roster
// for this season. Players found on file are not changed.

/** Pasted text: the admin's own input, written as the admin. */
const ORIGIN: RowOrigin = { kind: "paste" };

export type RosterImportResult = PreviewSaveResult;

function teamTarget(teamId: number, seasonId: number): RosterTarget {
  return {
    scope: { kind: "team", teamId, seasonId },
    requireOwner: async (executor) => {
      await requireTeamSeason(executor, teamId, seasonId);
    },
    readRows: (executor) => executor.select({
      id: teamRosters.id, playerId: teamRosters.playerId, number: teamRosters.number, position: teamRosters.position, hasLeft: teamRosters.hasLeft,
    }).from(teamRosters).where(and(eq(teamRosters.teamId, teamId), eq(teamRosters.seasonId, seasonId))),
    addRow: async (writer, playerId, fields) => {
      await writer.insert(teamRosters, { playerId, teamId, seasonId, number: fields.number, position: fields.position, createdAt: Date.now() });
    },
    updateRow: async (writer, row, fields) => {
      await writer.update(teamRosters, { id: row.id }, fields);
    },
  };
}

/** "Pārbaudīt": the plan of the pasted text. Reads only. */
export async function previewRosterImport(
  teamId: number, seasonId: number, rawText: unknown, rawSurnameFirst: unknown,
): Promise<SaveResult<RosterPlan>> {
  const parsed = parseImportText(rawText);
  if ("error" in parsed) return parsed;
  const order = parseSurnameFirst(rawSurnameFirst);
  if ("error" in order) return order;
  return previewRoster(teamTarget(teamId, seasonId), previewLines(parsed.text, order), ORIGIN);
}

/** "Saglabāt": all or nothing. A row whose basis changed since the preview comes back "novecojis" with a fresh plan. */
export async function saveRosterImport(teamId: number, seasonId: number, raw: unknown, by: AdminWrite): Promise<RosterImportResult> {
  const parsed = parseRosterImportSubmission(raw);
  if ("error" in parsed) return parsed;
  const { text, surnameFirst, answers, versions } = parsed.submission;
  return saveRosterPreview({ target: teamTarget(teamId, seasonId), lines: previewLines(text, { surnameFirst }), origin: ORIGIN, answers, versions, by });
}
