import "server-only";

import { eq } from "drizzle-orm";

import { playerAliases, players } from "@/db/schema";
import type { MatchablePlayer } from "@/lib/preview/person-match";
import type { Executor } from "@/lib/write/table-keys";

// Every player with their remembered name variants: the candidates of "Kas tas ir?". Read-only. The preview reads it
// with the database, the save again inside its write transaction, so both see the same kind of basis.
export async function readMatchablePlayers(executor: Executor): Promise<MatchablePlayer[]> {
  // One after the other: inside a transaction both reads go through the same connection.
  const rows = await executor.select({
    id: players.id, name: players.name, birthdate: players.birthdate, adminNote: players.adminNote, status: players.status,
  }).from(players);
  const variants = await executor.select({ playerId: playerAliases.ownerId, value: playerAliases.value })
    .from(playerAliases).where(eq(playerAliases.kind, "name"));
  const variantsByPlayer = new Map<number, string[]>();
  for (const variant of variants) variantsByPlayer.set(variant.playerId, [...(variantsByPlayer.get(variant.playerId) ?? []), variant.value]);
  return rows.map((row) => ({ ...row, nameVariants: variantsByPlayer.get(row.id) ?? [] }));
}
