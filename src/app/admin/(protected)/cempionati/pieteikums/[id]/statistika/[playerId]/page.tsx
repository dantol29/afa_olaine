import { eq } from "drizzle-orm";
import { notFound } from "next/navigation";

import { CsvExportLink } from "@/components/admin/csv-export-link";
import { PlayerGamesTable, PlayerTotals } from "@/components/admin/season-stats";
import { TextLink } from "@/components/admin/text-link";
import { db } from "@/db/client";
import { players } from "@/db/schema";
import { loadEntryPlayerGames } from "@/lib/admin-season-stats";
import { requireAdmin } from "@/lib/admin-session";
import { loadEntryCard } from "@/lib/admin-sports-data";
import { isPlayerGameSort, sortPlayerGames } from "@/lib/rules/season-stats";

export default async function AdminSeasonPlayerPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string; playerId: string }>;
  searchParams: Promise<{ sort?: string; dir?: string }>;
}) {
  const user = await requireAdmin();
  const [{ id, playerId: rawPlayerId }, query] = await Promise.all([params, searchParams]);
  const sort = isPlayerGameSort(query.sort) ? query.sort : "date";
  const reversed = query.dir === "reverse";
  const entryId = Number(id);
  const playerId = Number(rawPlayerId);
  if (!Number.isSafeInteger(entryId) || !Number.isSafeInteger(playerId)) notFound();
  const [entry, [person]] = await Promise.all([
    loadEntryCard(entryId),
    db.select({ name: players.name }).from(players).where(eq(players.id, playerId)),
  ]);
  if (!entry || !person) notFound();
  const { player, games } = await loadEntryPlayerGames(entry.id, playerId);

  return (
    <div>
      <div className="mb-6">
        <h1 className="text-2xl font-extrabold text-fg">{person.name}: spēles</h1>
        <p className="mt-1 text-sm text-fg-subtle">
          <TextLink href={`/admin/cempionati/pieteikums/${entry.id}/statistika`}>
            {entry.sportName} · {entry.seasonName} · {entry.championshipName} · {entry.name}
          </TextLink>
        </p>
        <p className="mt-1 text-sm"><TextLink href={`/admin/speletaji/${playerId}`}>Spēlētāja kartīte</TextLink></p>
        {user.role === "owner" && (
          <p className="mt-2"><CsvExportLink href={`/admin/cempionati/pieteikums/${entry.id}/statistika/${playerId}/csv?sort=${sort}${reversed ? "&dir=reverse" : ""}`} /></p>
        )}
      </div>
      {games.length === 0 ? (
        <p className="text-sm text-fg-subtle">Šajā pieteikumā spēlētājam nav nevienas aizvadītas spēles.</p>
      ) : (
        <>
          <PlayerTotals player={player} />
          <PlayerGamesTable
            games={sortPlayerGames(games, sort, reversed)} sort={sort} reversed={reversed} href={`/admin/cempionati/pieteikums/${entry.id}/statistika/${playerId}`}
          />
        </>
      )}
    </div>
  );
}
