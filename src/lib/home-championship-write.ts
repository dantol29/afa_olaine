import "server-only";

import { championships } from "@/db/schema";
import { readHomeState } from "@/lib/home-championship-server";
import { homeChampionshipId, keptHomeChampionshipId } from "@/lib/rules/home-championship";
import type { AuditWriter } from "@/lib/write/audit-write";

// The writes that change which championships may be the homepage's main one (a championship's flags, an entry and its
// teams, the sport's main team) keep the main one while it may still be it (rules/home-championship.ts): a former
// main one with an old sort_order would otherwise take the place back by itself. Inside the write's transaction.

/** sort_order says only which championship is the homepage's main one: 1 on it, none on every other, in all seasons. */
export async function pinMain(writer: AuditWriter, mainId: number): Promise<void> {
  const rows = await writer.tx.select({ id: championships.id, sortOrder: championships.sortOrder }).from(championships).orderBy(championships.id);
  for (const row of rows) {
    const sortOrder = row.id === mainId ? 1 : null;
    if (row.sortOrder !== sortOrder) await writer.update(championships, { id: row.id }, { sortOrder });
  }
}

/** Runs `write`, then pins the main one of before when the rule alone would now pick another while it may still be it. */
export async function keepMainChampionship<T>(writer: AuditWriter, write: () => Promise<T>): Promise<T> {
  const mainBefore = homeChampionshipId((await readHomeState(writer.tx)).data);
  const result = await write();
  const { data } = await readHomeState(writer.tx);
  const kept = keptHomeChampionshipId(mainBefore, data);
  if (kept !== null && kept !== homeChampionshipId(data)) await pinMain(writer, kept);
  return result;
}
