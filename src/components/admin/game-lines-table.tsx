import { TextLink } from "@/components/admin/text-link";
import { TableScroll } from "@/components/admin/table-scroll";
import { GAME_TITLE_WRAP_CLASS, keepNumberWithName } from "@/lib/game-title-wrap";
import type { GameLine } from "@/lib/admin-sports-data";
import { formatFullDate } from "@/lib/date-display";

// A list of games on the cards of Vietas, Pretinieki and an entry (Spēles): when, who, score, state. A game opens its
// card in Spēles.

const STATUS_LABELS: Record<string, string> = { normal: "", cancelled: "atcelta", technical: "tehniskais", postponed: "pārcelta" };

export function GameLinesTable({ games, empty = "Spēļu nav." }: { games: GameLine[]; empty?: string }) {
  return (
    <TableScroll>
      <table className="w-full overflow-hidden rounded-xl bg-surface text-left text-sm shadow-sm">
        <thead>
          <tr className="border-b border-line-strong text-fg-subtle">
            <th className="p-4 font-semibold">Datums</th>
            <th className="p-4 font-semibold">Spēle</th>
            <th className="p-4 font-semibold">Rezultāts</th>
            <th className="p-4 font-semibold">Čempionāts</th>
          </tr>
        </thead>
        <tbody>
          {games.map((game) => (
            <tr key={game.id} className="border-b border-line last:border-0">
              <td className="whitespace-nowrap p-4 text-fg-subtle">{formatFullDate(game.date)} {game.startTime}</td>
              <td className="p-4 font-semibold text-fg">
                <TextLink href={`/admin/speles/${game.id}`} className={GAME_TITLE_WRAP_CLASS}>{keepNumberWithName(`${game.home} — ${game.away}`)}</TextLink>
                {STATUS_LABELS[game.status] && <span className="ml-2 text-xs font-normal text-brand">{STATUS_LABELS[game.status]}</span>}
              </td>
              <td className="p-4 text-fg-subtle">{game.score ?? "—"}</td>
              <td className="p-4 text-fg-subtle">{game.championship}</td>
            </tr>
          ))}
          {games.length === 0 && (
            <tr>
              <td colSpan={4} className="p-8 text-center text-fg-subtle">{empty}</td>
            </tr>
          )}
        </tbody>
      </table>
    </TableScroll>
  );
}
