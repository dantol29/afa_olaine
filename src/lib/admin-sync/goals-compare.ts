// «Salīdzinājums ar LFF»: the goals of each player on the source's team page against the goals the protocols of the
// entry's games give. A difference is shown, never changed. Pure.
import { nameKey } from "@/lib/player-import";

export type SourcePlayerGoals = { personId: string | null; name: string; goals: number | null };
export type OurPlayerGoals = { playerId: number; name: string; goals: number; sourceIds: readonly string[] };

export type GoalsRow = {
  name: string;
  source: number | null;
  ours: number | null;
  /** The source's total is higher or lower than the protocols', or only one side knows the player. */
  status: "same" | "differs" | "sourceOnly" | "oursOnly";
};

const STATUS_ORDER: Record<GoalsRow["status"], number> = { differs: 0, sourceOnly: 1, oursOnly: 2, same: 3 };

/**
 * A source player is ours by the number the source gave (a remembered `sourceIds` of the player), else by name.
 * A source row without a goals column counts as 0 (the page lists a player without goals as empty). Players with no
 * goals on either side are left out. Rows that differ come first.
 */
export function compareGoals(source: readonly SourcePlayerGoals[], ours: readonly OurPlayerGoals[]): GoalsRow[] {
  const unmatched = new Map(ours.map((player) => [player.playerId, player]));
  const rows: GoalsRow[] = [];
  for (const row of source) {
    const byNumber = row.personId === null ? undefined : [...unmatched.values()].find((player) => player.sourceIds.includes(row.personId as string));
    const byName = byNumber ?? [...unmatched.values()].find((player) => nameKey(player.name) === nameKey(row.name));
    if (byName) unmatched.delete(byName.playerId);
    const sourceGoals = row.goals ?? 0;
    if (!byName && sourceGoals === 0) continue;
    const ourGoals = byName?.goals ?? null;
    rows.push({
      name: row.name, source: sourceGoals, ours: ourGoals,
      status: byName === undefined ? "sourceOnly" : sourceGoals === ourGoals ? "same" : "differs",
    });
  }
  for (const player of unmatched.values()) {
    if (player.goals > 0) rows.push({ name: player.name, source: null, ours: player.goals, status: "oursOnly" });
  }
  return rows.filter((row) => row.status !== "same" || (row.source ?? 0) > 0)
    .sort((a, b) => STATUS_ORDER[a.status] - STATUS_ORDER[b.status] || a.name.localeCompare(b.name, "lv"));
}
