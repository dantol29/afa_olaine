import "server-only";

import { eq } from "drizzle-orm";
import type { SQLiteTable } from "drizzle-orm/sqlite-core";

import { db } from "@/db/client";
import { championships, entries, opponents, players, seasons, sources, sports, staff, staffRoles, teams, venues } from "@/db/schema";
import { AdminInputError } from "@/lib/admin-content-write";
import { describeReferences, findBlockingReferences } from "@/lib/admin-references";
import type { AuditWriter } from "@/lib/write/audit-write";
import type { Executor } from "@/lib/write/table-keys";

// Whether a club record may be deleted, one rule per kind, asked twice: by the screen before the admin says "yes"
// (cards with the page, lists on click) and by the write inside its transaction. Both therefore say the same words.

export type DeletableKind =
  "sport" | "season" | "championship" | "entry" | "source" | "team" | "player" | "staff" | "role" | "venue" | "opponent";

type Rule = { table: SQLiteTable; /** The record as the object of "nevar dzēst". */ what: string; /** What to do instead. */ advice: string };

const RULES: Record<DeletableKind, Rule> = {
  // A main team or a current season is always one of the sport's own teams or seasons, so they block here too.
  sport: { table: sports, what: "Sporta veidu", advice: "Sporta veidu ar sezonām vai komandām dzēst nevar." },
  season: { table: seasons, what: "Sezonu", advice: "Sezonu ar sastāviem vai čempionātiem dzēst nevar; pašreizējo sezonu vispirms nomainiet." },
  championship: { table: championships, what: "Čempionātu", advice: "Čempionātu ar vēsturi atzīmējiet kā neaktuālu." },
  entry: { table: entries, what: "Pieteikumu", advice: "Pieteikumu ar spēlēm atstājiet vēsturei." },
  source: { table: sources, what: "Avotu", advice: "Avots jau ir strādājis — noņemiet «Ielādēt automātiski», vēsture paliek." },
  team: { table: teams, what: "Komandu", advice: "Komandu ar vēsturi atzīmējiet kā neaktīvu." },
  player: {
    table: players, what: "Spēlētāju",
    advice: "Spēlētāju ar vēsturi paslēpiet vai atzīmējiet kā bijušo; kļūdainu sastāva rindu var noņemt komandas sastāvā.",
  },
  staff: { table: staff, what: "Cilvēku", advice: "Cilvēku ar vēsturi atzīmējiet kā bijušo vai paslēpiet." },
  role: { table: staffRoles, what: "Lomu", advice: "Vispirms noņemiet amatus ar šo lomu." },
  venue: { table: venues, what: "Vietu", advice: "Ja tā ir tā pati vieta, kas cita, apvienojiet tās ar „Apvienot ar…”." },
  opponent: { table: opponents, what: "Pretinieku", advice: "Ja tas ir tas pats, kas cits, apvienojiet tos ar „Apvienot ar…”." },
};

/** A worked connection of an entry keeps the entry: the journal refers to it for good. */
const ENTRY_SOURCE_ADVICE = "Tā avots jau ir strādājis — noņemiet avotam «Ielādēt automātiski», pieteikums paliek vēsturei.";

async function referencedBlocker(executor: Executor, table: SQLiteTable, id: number, what: string, advice: string): Promise<string | null> {
  const references = await findBlockingReferences(executor, table, id);
  return references.length > 0 ? `${what} nevar dzēst: uz to atsaucas citi ieraksti (${describeReferences(references)}). ${advice}` : null;
}

/** Why the record cannot be deleted, or null when it can (also when it is already gone). Reads only. */
export async function deleteBlocker(executor: Executor, kind: DeletableKind, id: number): Promise<string | null> {
  const { table, what, advice } = RULES[kind];
  if (kind === "team") {
    const [mainOf] = await executor.select({ name: sports.name }).from(sports).where(eq(sports.mainTeamId, id));
    if (mainOf) return `Komandu nevar dzēst: tā ir sporta veida "${mainOf.name}" pamatkomanda.`;
  }
  const referenced = await referencedBlocker(executor, table, id, what, advice);
  if (referenced || kind !== "entry") return referenced;
  for (const source of await executor.select({ id: sources.id }).from(sources).where(eq(sources.entryId, id))) {
    const worked = await referencedBlocker(executor, sources, source.id, what, ENTRY_SOURCE_ADVICE);
    if (worked) return worked;
  }
  return null;
}

/** The same question for a screen, outside a write. */
export function currentDeleteBlocker(kind: DeletableKind, id: number): Promise<string | null> {
  return deleteBlocker(db, kind, id);
}

/** Refuses the write when the record cannot be deleted. */
export async function requireDeletable(writer: AuditWriter, kind: DeletableKind, id: number): Promise<void> {
  const blocker = await deleteBlocker(writer.tx, kind, id);
  if (blocker) throw new AdminInputError(blocker);
}
