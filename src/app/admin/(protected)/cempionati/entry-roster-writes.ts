import "server-only";

import { and, eq } from "drizzle-orm";

import { entries, entryRosters } from "@/db/schema";
import { type BatchSaveResult, saveBatch } from "@/lib/admin-batch";
import { AdminInputError, type SaveResult } from "@/lib/admin-content-write";
import {
  type EntryRosterInput, parseEntryRosterInput, parseEntryRosterRowInput, parseEntryRosterSubmission,
} from "@/lib/admin-input/entry-roster";
import {
  manualLines, type PreviewLine, type PreviewSaveResult, previewLines, type RosterPlan, type RowOrigin,
} from "@/lib/preview/roster-plan";
import { previewRoster, type RosterTarget, saveRosterPreview } from "@/lib/preview/roster-save";
import { versionOf } from "@/lib/preview/version";

// An entry's roster (Pieteikums), kept apart from the Server Actions so tests can run it. "Ielīmēt tekstu" and
// "Pievienot manuāli" both go through the shared preview (src/lib/preview/roster-save.ts): such input has no
// connection, so no question is stored anywhere; every "Kas tas ir?" is answered before saving and the save is the
// admin's, so the number and position of these rows count as the admin's own edit. Numbers and positions are also
// edited, and rows removed, right in the roster: collected there and saved together.

type AfterCommit = () => void | Promise<void>;

function entryTarget(entryId: number): RosterTarget {
  return {
    scope: { kind: "entry", entryId },
    requireOwner: async (executor) => {
      const [entry] = await executor.select({ id: entries.id }).from(entries).where(eq(entries.id, entryId));
      if (!entry) throw new AdminInputError("Pieteikums nav atrasts.");
    },
    readRows: async (executor) => {
      const rows = await executor.select({ id: entryRosters.id, playerId: entryRosters.playerId, number: entryRosters.number, position: entryRosters.position })
        .from(entryRosters).where(eq(entryRosters.entryId, entryId));
      // An entry roster has no "aizgājis".
      return rows.map((row) => ({ ...row, hasLeft: false }));
    },
    addRow: async (writer, playerId, fields) => {
      await writer.insert(entryRosters, { entryId, playerId, number: fields.number, position: fields.position, createdAt: Date.now() });
    },
    updateRow: async (writer, row, fields) => {
      await writer.update(entryRosters, { id: row.id }, { number: fields.number, position: fields.position });
    },
  };
}

function linesOf(input: EntryRosterInput): { lines: PreviewLine[]; origin: RowOrigin } {
  return input.kind === "paste"
    ? { lines: previewLines(input.text, input.options), origin: { kind: "paste" } }
    : { lines: manualLines(input.rows), origin: { kind: "manual" } };
}

/** "Pārbaudīt": the plan of the pasted text or the manual rows. Reads only. */
export async function previewEntryRoster(entryId: number, raw: unknown): Promise<SaveResult<RosterPlan>> {
  const parsed = parseEntryRosterInput(raw);
  if ("error" in parsed) return parsed;
  const { lines, origin } = linesOf(parsed.input);
  return previewRoster(entryTarget(entryId), lines, origin);
}

/** "Saglabāt": all or nothing, as the admin. A row whose basis changed since the preview comes back "novecojis". */
export async function saveEntryRoster(entryId: number, raw: unknown, afterCommit: AfterCommit): Promise<PreviewSaveResult> {
  const parsed = parseEntryRosterSubmission(raw);
  if ("error" in parsed) return parsed;
  const { input, answers, versions } = parsed.submission;
  const { lines, origin } = linesOf(input);
  return saveRosterPreview({ target: entryTarget(entryId), lines, origin, answers, versions, afterCommit });
}

/** What the Sastāvs tab shows of a roster row and may change. */
export const entryRosterVersion = (row: { number: number | null; position: string | null }) => versionOf([row.number, row.position]);

/**
 * "Saglabāt izmaiņas" of an entry's roster (row kind "r"): numbers and positions, and players taken out (their games
 * and goals stay). Players are added through the preview only.
 */
export function saveEntryRosterChanges(entryId: number, formData: FormData, afterCommit: AfterCommit): Promise<BatchSaveResult> {
  return saveBatch(formData, ["r"], afterCommit, async (writer) => {
    await entryTarget(entryId).requireOwner(writer.tx);
    const find = async (id: number) => {
      const [row] = await writer.tx.select().from(entryRosters).where(and(eq(entryRosters.id, id), eq(entryRosters.entryId, entryId)));
      return row;
    };
    return {
      rows: {
        r: {
          readVersion: async (id) => {
            const row = await find(id);
            return row ? entryRosterVersion(row) : null;
          },
          remove: (id) => writer.remove(entryRosters, { id }),
          update: async (id, data) => {
            const parsed = parseEntryRosterRowInput(data, (await find(id))!.position);
            if (parsed.error !== undefined) throw new AdminInputError(parsed.error);
            await writer.update(entryRosters, { id }, parsed);
          },
        },
      },
    };
  });
}
