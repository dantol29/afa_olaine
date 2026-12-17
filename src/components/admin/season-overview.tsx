import { FoldingRows } from "@/components/admin/folding-rows";
import { PartNote, SortHeading } from "@/components/admin/season-stats";
import { TableScroll } from "@/components/admin/table-scroll";
import { TextLink } from "@/components/admin/text-link";
import type { PlayerFigures, SeasonSort, SeasonStats, SeasonTotalRow } from "@/lib/rules/season-stats";
import { cn } from "@/lib/utils";

export type SeasonEntryTile = {
  entryId: number; entry: string; championship: string; isFriendly: boolean;
  totals: SeasonStats["totals"];
  /** Set where not one score was kept: then there are no results to show. */
  gamesWithoutScore?: number;
};

/** The season's entries, each one press from its own statistics. */
export function SeasonEntryTiles({ entries }: { entries: readonly SeasonEntryTile[] }) {
  return (
    <div className="mb-3 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
      {entries.map(({ entryId, entry, championship, isFriendly, totals, gamesWithoutScore }) => (
        <div key={entryId} className="rounded-xl bg-surface p-4 shadow-sm">
          <p className="text-sm font-semibold"><TextLink href={`/admin/cempionati/pieteikums/${entryId}/statistika`}>{championship}</TextLink></p>
          <p className="text-xs text-fg-subtle">{entry}{isFriendly && " · kopsummā neskaitās"}</p>
          {gamesWithoutScore !== undefined
            ? <p className="mt-3 text-sm font-extrabold tabular-nums text-fg">{gamesWithoutScore} sp.</p>
            : (
              <>
                <p className="mt-3 text-sm font-extrabold tabular-nums text-fg">{totals.games} sp. · vārti {totals.scored}:{totals.conceded}</p>
                <p className="text-xs text-fg-subtle">{totals.wins} uzv. · {totals.draws} neizšķ. · {totals.losses} zaud.</p>
              </>
            )}
        </div>
      ))}
    </div>
  );
}

const COLUMNS: { sort: SeasonSort; label: string }[] = [
  { sort: "name", label: "Spēlētājs" },
  { sort: "games", label: "Spēles" },
  { sort: "goals", label: "Vārti" },
  { sort: "starts", label: "No sākuma" },
  { sort: "minutes", label: "Minūtes" },
  { sort: "yellow", label: "Dzeltenās" },
  { sort: "red", label: "Sarkanās" },
];

function Cells({ row, total = false }: { row: PlayerFigures; total?: boolean }) {
  const cell = cn("text-right tabular-nums", total ? "p-4 font-extrabold text-fg" : "px-4 py-3 text-fg-subtle");
  return (
    <>
      <td className={cell}>{row.games}</td>
      <td className={cell}>{row.goals}</td>
      <td className={cell}>{row.starts ?? "—"}{row.starts !== null && <PartNote counted={row.splitGames} games={row.games} />}</td>
      <td className={cell}>{row.minutes ?? "—"}{row.minutes !== null && <PartNote counted={row.minuteGames} games={row.games} />}</td>
      <td className={cell}>{row.yellow}</td>
      <td className={cell}>{row.red}</td>
    </>
  );
}

/** Every player's sums over the season; the triangle opens their figures in each championship. */
export function SeasonTotalsTable({ rows, sort, reversed = false, href }: {
  rows: readonly SeasonTotalRow[];
  sort: SeasonSort;
  reversed?: boolean;
  /** The page's address without the sorting. */
  href: string;
}) {
  return (
    <TableScroll>
      <table className="w-full overflow-hidden rounded-xl bg-surface text-left text-sm shadow-sm">
        <thead>
          <tr className="border-b border-line-strong text-fg-subtle">
            {COLUMNS.map((column) => (
              <SortHeading key={column.sort} column={column.sort} label={column.label} sorting={{ sort, reversed, href, defaultSort: "minutes" }}
                firstAscending={column.sort === "name"} right={column.sort !== "name"} />
            ))}
          </tr>
        </thead>
        {rows.map((row) => (
          <FoldingRows
            key={row.playerId}
            search={row.name}
            label={`${row.name}: pa čempionātiem`}
            title={(
              <>
                <span className="whitespace-nowrap"><TextLink href={`/admin/speletaji/${row.playerId}?tab=statistika`}>{row.name}</TextLink></span>
              </>
            )}
            cells={<Cells row={row} total />}
          >
            {row.parts.map((part) => (
              <tr key={part.entryId} className="border-t border-line">
                <td className="px-4 py-3 text-xs text-fg-subtle">
                  <span className="whitespace-nowrap"><TextLink href={`/admin/cempionati/pieteikums/${part.entryId}/statistika/${row.playerId}`}>{part.label}</TextLink></span>
                  {part.isFriendly && <span className="mt-1 block whitespace-nowrap">neskaitās</span>}
                </td>
                <Cells row={part.figures} />
              </tr>
            ))}
          </FoldingRows>
        ))}
      </table>
    </TableScroll>
  );
}
