import type { ReactNode } from "react";
import { TableScroll } from "@/components/admin/table-scroll";
import { TextLink } from "@/components/admin/text-link";
import { formatFullDate } from "@/lib/date-display";
import { outcomeLetter, partText } from "@/lib/season-stats-text";
import { scoreMargin, seasonLeaders, sumFigures, type CoverageGap, type OfficialCard, type PlayerFigures, type LeaderFigure, type CoverageSort, type DataCoverage, type PlayerGame, type PlayerGameSort, type SeasonPlayer, type SeasonSort, type SeasonStats } from "@/lib/rules/season-stats";
import type { CoachHistoryRow, SeasonOfficialRow } from "@/lib/admin-season-stats";
import { cn } from "@/lib/utils";

const COLUMNS: { sort: SeasonSort; label: string }[] = [
  { sort: "name", label: "Spēlētājs" },
  { sort: "games", label: "Spēles" },
  { sort: "starts", label: "No sākuma" },
  { sort: "fromBench", label: "Uz maiņu" },
  { sort: "minutes", label: "Minūtes" },
  { sort: "goals", label: "Vārti" },
  { sort: "yellow", label: "Dzeltenās" },
  { sort: "red", label: "Sarkanās" },
];

/** A sum over part of the player's games says so, or it would read as the whole. */
export function PartNote({ counted, games }: { counted: number; games: number }) {
  if (counted >= games) return null;
  return <span className="mt-1 block whitespace-nowrap text-xs font-normal text-fg-subtle">{counted} no {games} sp.</span>;
}

type Sorting = { sort: string; reversed: boolean; defaultSort: string; href: string };

/** A column heading that sorts by its column: one press sorts, the next turns it round, the third goes back to the
 *  table's usual order. The usual column has only the last two. */
export function SortHeading({ column, label, sorting, firstAscending = false, right = false, after }: {
  column: string; label: string; sorting: Sorting; firstAscending?: boolean; right?: boolean;
  /** Next to the heading, not part of the link (a help sign). */
  after?: ReactNode;
}) {
  const { sort, reversed, defaultSort, href } = sorting;
  const active = column === sort;
  const ascending = firstAscending !== reversed;
  const join = href.includes("?") ? "&" : "?";
  const next = !active ? (column === defaultSort ? href : `${href}${join}sort=${column}`)
    : reversed ? href : `${href}${join}sort=${column}&dir=reverse`;
  return (
    <th aria-sort={!active ? undefined : ascending ? "ascending" : "descending"}
      className={cn("p-4 font-semibold", right && "text-right", active && "text-brand")}>
      <span className="whitespace-nowrap">
        <TextLink href={next}>{label}</TextLink>
        {active && (ascending ? " ↑" : " ↓")}
        {after && <> {after}</>}
      </span>
    </th>
  );
}

/** A row of large figures over a statistics table. */
function Figures({ figures }: { figures: readonly { label: string; value: number | string; note?: string; href?: string }[] }) {
  return (
    <dl className="mb-5 flex flex-wrap gap-6 rounded-xl bg-surface p-4 shadow-sm">
      {figures.map(({ label, value, note, href }) => (
        <div key={label}>
          <dt className="text-xs font-semibold text-fg-subtle">{label}</dt>
          <dd className="text-2xl font-extrabold tabular-nums text-fg">{href ? <TextLink href={href}>{value}</TextLink> : value}</dd>
          {note && <dd className="text-xs text-fg-subtle">{note}</dd>}
        </div>
      ))}
    </dl>
  );
}

/** Where not one score was kept (`gamesWithoutScore`) there are no results to show, only how many games there were. */
/** `gamesHref`: where the games behind the first figure are listed. */
export function SeasonTotals({ totals, gamesWithoutScore, gamesHref }: { totals: SeasonStats["totals"]; gamesWithoutScore?: number; gamesHref?: string }) {
  return (
    <Figures figures={gamesWithoutScore !== undefined ? [{ label: "Spēles", value: gamesWithoutScore, href: gamesHref }] : [
      { label: "Spēles", value: totals.games, href: gamesHref }, { label: "Uzvaras", value: totals.wins },
      { label: "Neizšķirti", value: totals.draws }, { label: "Zaudējumi", value: totals.losses },
      { label: "Vārti", value: `${totals.scored}:${totals.conceded}` },
    ]} />
  );
}

/** One player's sums over the games of the list below; `player` is absent for one who never took the field. */
export function PlayerTotals({ player }: { player?: SeasonPlayer }) {
  const part = (counted: number) => (player && counted < player.games ? `${counted} no ${player.games} sp.` : undefined);
  return (
    <Figures figures={[
      { label: "Spēles", value: player?.games ?? 0 },
      { label: "No sākuma", value: player?.starts ?? "—", note: player?.starts == null ? undefined : part(player.splitGames) },
      { label: "Uz maiņu", value: player?.fromBench ?? "—", note: player?.fromBench == null ? undefined : part(player.splitGames) },
      { label: "Minūtes", value: player?.minutes ?? "—", note: player?.minutes == null ? undefined : part(player.minuteGames) },
      { label: "Vārti", value: player?.goals ?? 0 },
      { label: "Dzeltenās", value: player?.yellow ?? 0 },
      { label: "Sarkanās", value: player?.red ?? 0 },
    ]} />
  );
}

export type PlayerGameRow = PlayerGame & { date: string; opponent: string; atHome: boolean; score: string | null };

const cardsText = ({ yellow, red }: PlayerGame) =>
  [yellow > 0 ? "Dzeltenā" : null, red > 0 ? "Sarkanā" : null].filter(Boolean).join(", ") || "—";

const GAME_COLUMNS: { sort: PlayerGameSort; label: string; right?: boolean }[] = [
  { sort: "date", label: "Spēle" },
  { sort: "result", label: "Rezultāts", right: true },
  { sort: "part", label: "Dalība" },
  { sort: "minutes", label: "Minūtes", right: true },
  { sort: "goals", label: "Vārti", right: true },
  { sort: "cards", label: "Kartītes" },
];

/** Win, draw or loss for us: the score alone is written home first and does not say. */
function Outcome({ margin }: { margin: number | null }) {
  if (margin === null) return null;
  const [, word] = outcomeLetter(margin);
  const tone = margin > 0 ? "text-success" : margin < 0 ? "text-danger-bright" : "text-fg-subtle";
  return <span className={cn("block text-xs font-semibold", tone)}>{word}</span>;
}

export function PlayerGamesTable({ games, sort, reversed = false, href }: {
  games: readonly PlayerGameRow[];
  sort: PlayerGameSort;
  reversed?: boolean;
  /** The page's address without the sorting. */
  href: string;
}) {
  return (
    <TableScroll>
      <table className="w-full overflow-hidden rounded-xl bg-surface text-left text-sm shadow-sm">
        <thead>
          <tr className="border-b border-line-strong text-fg-subtle">
            {GAME_COLUMNS.map((column) => (
              <SortHeading key={column.sort} column={column.sort} label={column.label} sorting={{ sort, reversed, href, defaultSort: "date" }}
                right={column.right} />
            ))}
          </tr>
        </thead>
        <tbody>
          {games.map((game) => (
            <tr key={game.gameId} className="border-b border-line last:border-0">
              <td className="p-4 font-semibold text-fg">
                <span className="whitespace-nowrap"><TextLink href={`/admin/speles/${game.gameId}`}>{game.opponent}</TextLink></span>
                <span className="mt-1 block whitespace-nowrap text-xs font-normal text-fg-subtle">
                  {formatFullDate(game.date)} · {game.atHome ? "mājās" : "izbraukumā"}
                </span>
              </td>
              <td className="p-4 text-right tabular-nums text-fg">
                <span className="whitespace-nowrap">{game.score ?? "—"}<Outcome margin={scoreMargin(game)} /></span>
              </td>
              <td className="p-4 text-fg-muted"><span className="whitespace-nowrap">{partText(game)}</span></td>
              <td className="p-4 text-right tabular-nums font-semibold text-fg">{game.minutes ?? "—"}</td>
              <td className="p-4 text-right tabular-nums text-fg">{game.goals}</td>
              <td className="p-4 text-fg-subtle">{cardsText(game)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </TableScroll>
  );
}

/** Each column's heading is a link that sorts by it. An unknown figure is a dash, never a zero. */
export function SeasonPlayersTable({ players, sort, reversed = false, href }: {
  players: readonly (SeasonPlayer & { name: string; birthYear: string })[];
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
        <tbody>
          {players.map((row) => (
            <tr key={row.playerId} data-admin-search-item={row.name} className="border-b border-line last:border-0">
              <td className="p-4 font-semibold text-fg">
                <span className="whitespace-nowrap"><TextLink href={`${href}/${row.playerId}`}>{row.name}</TextLink></span>
              </td>
              <td className="p-4 text-right tabular-nums text-fg">{row.games}</td>
              <td className="p-4 text-right tabular-nums text-fg-subtle">{row.starts ?? "—"}{row.starts !== null && <PartNote counted={row.splitGames} games={row.games} />}</td>
              <td className="p-4 text-right tabular-nums text-fg-subtle">{row.fromBench ?? "—"}{row.fromBench !== null && <PartNote counted={row.splitGames} games={row.games} />}</td>
              <td className="p-4 text-right tabular-nums font-semibold text-fg">
                {row.minutes ?? "—"}
                {row.minutes !== null && <PartNote counted={row.minuteGames} games={row.games} />}
              </td>
              <td className="p-4 text-right tabular-nums text-fg">{row.goals}</td>
              <td className="p-4 text-right tabular-nums text-fg-subtle">{row.yellow}</td>
              <td className="p-4 text-right tabular-nums text-fg-subtle">{row.red}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </TableScroll>
  );
}

const COVERAGE_COLUMNS: { sort: CoverageSort; label: string }[] = [
  { sort: "season", label: "Pieteikums" },
  { sort: "games", label: "Spēles" },
  { sort: "lineup", label: "Sastāvs" },
  { sort: "starters", label: "Sākumsastāvs" },
  { sort: "substitutions", label: "Maiņas" },
  { sort: "assists", label: "Piespēles" },
];

/** In every game — plain; in some — the brand colour, which is what asks for work; in none — quiet. */
/** A number short of the games opens the list of the games that lack it. */
function Covered({ count, games, listHref }: { count: number; games: number; listHref?: string }) {
  return (
    <td className={cn("p-4 text-right tabular-nums", count === games ? "text-fg" : count === 0 ? "text-fg-subtle" : "text-brand")}>
      {listHref && count < games ? <TextLink href={listHref}>{count}</TextLink> : count}
    </td>
  );
}

const gapHref = (href: string, entryId: number, gap: CoverageGap) => `${href}?entry=${entryId}&kas=${gap}#trukst`;

export function CoverageTable({ rows, sort, reversed = false, href }: {
  rows: readonly (DataCoverage & { entryId: number; entry: string; championship: string; season: string; sport: string })[];
  sort: CoverageSort;
  reversed?: boolean;
  /** The page's address without the sorting. */
  href: string;
}) {
  return (
    <TableScroll>
      <table className="w-full overflow-hidden rounded-xl bg-surface text-left text-sm shadow-sm">
        <thead>
          <tr className="border-b border-line-strong text-fg-subtle">
            {COVERAGE_COLUMNS.map((column) => (
              <SortHeading key={column.sort} column={column.sort} label={column.label} right={column.sort !== "season"}
                sorting={{ sort, reversed, href, defaultSort: "season" }} />
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <tr key={row.entryId} className="border-b border-line last:border-0">
              <td className="p-4 font-semibold text-fg">
                <span className="whitespace-nowrap">
                  <TextLink href={`/admin/cempionati/pieteikums/${row.entryId}/statistika`}>{row.championship}</TextLink>
                </span>
                <span className="mt-1 block whitespace-nowrap text-xs font-normal text-fg-subtle">{row.sport} · {row.season} · {row.entry}</span>
              </td>
              <td className="p-4 text-right tabular-nums font-semibold text-fg">{row.games}</td>
              <Covered count={row.lineup} games={row.games} listHref={gapHref(href, row.entryId, "lineup")} />
              <Covered count={row.starters} games={row.games} listHref={gapHref(href, row.entryId, "starters")} />
              <Covered count={row.substitutions} games={row.games} listHref={gapHref(href, row.entryId, "substitutions")} />
              {row.scoringGames === 0
                ? <td className="p-4 text-right text-fg-subtle">—</td>
                : <Covered count={row.assists} games={row.scoringGames} listHref={gapHref(href, row.entryId, "assists")} />}
            </tr>
          ))}
        </tbody>
      </table>
    </TableScroll>
  );
}

const LEADER_LABELS: Record<LeaderFigure, string> = {
  games: "Spēles", minutes: "Minūtes", goals: "Vārti", yellow: "Dzeltenās", red: "Sarkanās",
};

/** «Komandas vadība»: everyone the entry's protocols list, unlike the player tiles, which show the first three. */
function OfficialsTile({ officials }: { officials: readonly SeasonOfficialRow[] }) {
  return (
    <div className="rounded-xl bg-surface p-4 shadow-sm">
      <h3 className="mb-3 text-sm font-semibold text-fg-subtle">Komandas vadība</h3>
      <ul className="flex flex-col gap-2">
        {officials.map((person) => (
          <li key={person.staffId} className="text-sm">
            <div className="flex items-center justify-between gap-3">
              <TextLink href={`/admin/vadiba/${person.staffId}`}>{person.name}</TextLink>
              <span className="font-extrabold tabular-nums text-fg">{person.games} sp.</span>
            </div>
            <p className="text-xs text-fg-subtle">
              {[person.role, person.yellow > 0 && `dzeltenās ${person.yellow}`, person.red > 0 && `sarkanās ${person.red}`].filter(Boolean).join(" · ")}
            </p>
          </li>
        ))}
      </ul>
    </div>
  );
}

export function SeasonLeaders({ players, officials = [], href }: {
  players: readonly (SeasonPlayer & { name: string })[]; officials?: readonly SeasonOfficialRow[]; href: string;
}) {
  const boards = seasonLeaders(players);
  if (boards.length === 0 && officials.length === 0) return null;
  return (
    <section className="mb-6">
      <h2 className="mb-3 text-lg font-bold text-fg">Līderi</h2>
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
        {boards.map((board) => (
          <div key={board.figure} className="rounded-xl bg-surface p-4 shadow-sm">
            <h3 className="mb-3 text-sm font-semibold text-fg-subtle">{LEADER_LABELS[board.figure]}</h3>
            <ol className="flex flex-col gap-2">
              {board.rows.map(({ player, value }) => (
                <li key={player.playerId} className="flex items-center justify-between gap-3 text-sm">
                  <TextLink href={`${href}/${player.playerId}`}>{player.name}</TextLink>
                  <span className="text-right font-extrabold tabular-nums text-fg">
                    {value}
                    {board.figure === "minutes" && <PartNote counted={player.minuteGames} games={player.games} />}
                  </span>
                </li>
              ))}
            </ol>
          </div>
        ))}
        {officials.length > 0 && <OfficialsTile officials={officials} />}
      </div>
    </section>
  );
}

type HistoryRow = PlayerFigures & {
  entryId: number; entry: string; championship: string; season: string; sport: string; isFriendly: boolean;
};

const HISTORY_HEADS = ["Spēles", "No sākuma", "Minūtes", "Vārti", "Dzeltenās", "Sarkanās"];

function FigureCells({ row }: { row: PlayerFigures }) {
  const cell = "p-4 text-right tabular-nums text-fg";
  return (
    <>
      <td className={cell}>{row.games}</td>
      <td className={cell}>{row.starts ?? "—"}{row.starts !== null && <PartNote counted={row.splitGames} games={row.games} />}</td>
      <td className={cell}>{row.minutes ?? "—"}{row.minutes !== null && <PartNote counted={row.minuteGames} games={row.games} />}</td>
      <td className={cell}>{row.goals}</td>
      <td className={cell}>{row.yellow}</td>
      <td className={cell}>{row.red}</td>
    </>
  );
}

/** A player's entries, a table for each sport: their figures are not added together. A friendly championship is listed
 *  but stays out of the sum, as it does on the public profile. */
export function PlayerHistory({ rows, playerId }: { rows: readonly HistoryRow[]; playerId: number }) {
  return (
    <div className="flex flex-col gap-6">
      {[...new Set(rows.map((row) => row.sport))].map((sport) => {
        const own = rows.filter((row) => row.sport === sport);
        const counted = own.filter((row) => !row.isFriendly);
        return (
          <section key={sport}>
            <h2 className="mb-3 text-lg font-bold text-fg">{sport}</h2>
            <TableScroll>
              <table className="w-full overflow-hidden rounded-xl bg-surface text-left text-sm shadow-sm">
                <thead>
                  <tr className="border-b border-line-strong text-fg-subtle">
                    <th className="p-4 font-semibold">Pieteikums</th>
                    {HISTORY_HEADS.map((head) => <th key={head} className="whitespace-nowrap p-4 text-right font-semibold">{head}</th>)}
                  </tr>
                </thead>
                <tbody>
                  {own.map((row) => (
                    <tr key={row.entryId} className="border-b border-line last:border-0">
                      <td className="p-4 font-semibold text-fg">
                        <span className="whitespace-nowrap">
                          <TextLink href={`/admin/cempionati/pieteikums/${row.entryId}/statistika/${playerId}`}>{row.championship}</TextLink>
                        </span>
                        <span className="mt-1 block whitespace-nowrap text-xs font-normal text-fg-subtle">
                          {row.season} · {row.entry}{row.isFriendly && " · pārbaudes, kopsummā neskaitās"}
                        </span>
                      </td>
                      <FigureCells row={row} />
                    </tr>
                  ))}
                  {counted.length > 0 && (
                    <tr className="border-t border-line-strong">
                      <td className="p-4 font-semibold text-fg">Kopā</td>
                      <FigureCells row={sumFigures(counted)} />
                    </tr>
                  )}
                </tbody>
              </table>
            </TableScroll>
          </section>
        );
      })}
    </div>
  );
}

const COACH_HEADS = ["Spēles", "Dzeltenās", "Sarkanās"];

/** The person's work as an official, under their figures as a player (a «Vadība» record linked to the player). */
/** The games an official got a card in, each a link to the game; a dash when there are none. */
export function OfficialCardLinks({ cards }: { cards: readonly OfficialCard[] }) {
  if (cards.length === 0) return <span className="text-fg-subtle">—</span>;
  return (
    <>
      {[...cards].sort((a, b) => a.date.localeCompare(b.date) || (a.minute ?? 0) - (b.minute ?? 0)).map((card, index) => (
        <span key={`${card.gameId}-${index}`} className="block whitespace-nowrap">
          <TextLink href={`/admin/speles/${card.gameId}`}>{formatFullDate(card.date)}</TextLink>
          <span className="text-fg-subtle"> · {card.kind === "yellow" ? "dzeltenā" : "sarkanā"}{card.minute === null ? "" : `, ${card.minute}. min.`}</span>
        </span>
      ))}
    </>
  );
}

export function CoachHistory({ rows }: { rows: readonly CoachHistoryRow[] }) {
  if (rows.length === 0) return null;
  const sum = (key: "games" | "yellow" | "red") => rows.reduce((total, row) => total + row[key], 0);
  return (
    <section>
      <h2 className="mb-3 text-lg font-bold text-fg">Kā treneris <span className="text-sm font-normal text-fg-subtle">— no sadaļas „Vadība”</span></h2>
      <TableScroll>
        <table className="w-full overflow-hidden rounded-xl bg-surface text-left text-sm shadow-sm">
          <thead>
            <tr className="border-b border-line-strong text-fg-subtle">
              <th className="p-4 font-semibold">Pieteikums</th>
              {COACH_HEADS.map((head) => <th key={head} className="whitespace-nowrap p-4 text-right font-semibold">{head}</th>)}
              <th className="p-4 font-semibold">Kartītes</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => (
              <tr key={row.entryId} className="border-b border-line last:border-0">
                <td className="p-4 font-semibold text-fg">
                  <span className="whitespace-nowrap"><TextLink href={`/admin/cempionati/pieteikums/${row.entryId}/statistika`}>{row.championship}</TextLink></span>
                  <span className="mt-1 block whitespace-nowrap text-xs font-normal text-fg-subtle">{[row.season, row.entry, row.role].filter(Boolean).join(" · ")}</span>
                </td>
                <td className="p-4 text-right tabular-nums text-fg">{row.games}</td>
                <td className="p-4 text-right tabular-nums text-fg">{row.yellow}</td>
                <td className="p-4 text-right tabular-nums text-fg">{row.red}</td>
                <td className="p-4 text-fg"><OfficialCardLinks cards={row.cards} /></td>
              </tr>
            ))}
            <tr className="border-t border-line-strong">
              <td className="p-4 font-semibold text-fg">Kopā</td>
              <td className="p-4 text-right tabular-nums text-fg">{sum("games")}</td>
              <td className="p-4 text-right tabular-nums text-fg">{sum("yellow")}</td>
              <td className="p-4 text-right tabular-nums text-fg">{sum("red")}</td>
              <td className="p-4" />
            </tr>
          </tbody>
        </table>
      </TableScroll>
    </section>
  );
}
