import { notFound } from "next/navigation";

import { AdminTabs } from "@/components/admin/admin-tabs";
import { RecordHistory } from "@/components/admin/record-history";
import { RefusableDeleteButton } from "@/components/admin/refusable-delete-button";
import { games } from "@/db/schema";
import { loadClubPlayerChoices, loadGameCard, loadGameFormChoices, loadStaffChoices, type GameCard } from "@/lib/admin-games-data";
import { loadRecordHistory } from "@/lib/admin-record-history";
import { formatFullDate } from "@/lib/date-display";
import { sourceTypeLabel } from "@/lib/source-types";

import { deleteGame } from "../actions";
import { GameForm, type GameFormValues } from "./game-form";
import { LineupEditor } from "./lineup-editor";
import { ProtocolEditor } from "./protocol-editor";
import { StaffEditor } from "./staff-editor";

const TABS = [
  { key: "pamati", label: "Pamati" },
  { key: "protokols", label: "Protokols" },
  { key: "sastavs", label: "Sastāvs" },
  { key: "vadiba", label: "Vadība un tiesneši" },
  { key: "avoti", label: "Avoti" },
  { key: "vesture", label: "Vēsture" },
] as const;

const RIGA_DATE_TIME = new Intl.DateTimeFormat("lv-LV", {
  timeZone: "Europe/Riga", day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit",
});

function formValues(card: GameCard): GameFormValues {
  const { game } = card;
  const side = (entryId: number | null, opponentId: number | null) =>
    entryId !== null ? { kind: "entry" as const, id: entryId } : { kind: "opponent" as const, id: opponentId ?? 0 };
  return {
    championshipId: card.championship.id,
    home: side(game.homeEntryId, game.homeOpponentId),
    away: side(game.awayEntryId, game.awayOpponentId),
    date: game.date, startTime: game.startTime, endTime: game.endTime ?? "", venue: card.venue.name, status: game.status,
    homeScore: game.homeScore, awayScore: game.awayScore, extraTime: game.extraTime,
    homePenalties: game.homePenalties, awayPenalties: game.awayPenalties, round: game.round ?? "",
    playersPerSide: game.playersPerSide, periods: game.periods, periodMinutes: game.periodMinutes,
    attendance: game.attendance, notes: game.notes ?? "",
  };
}

export default async function AdminGameCardPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ tab?: string }>;
}) {
  const [{ id }, { tab }] = await Promise.all([params, searchParams]);
  if (id === "new") return <GameForm choices={await loadGameFormChoices()} />;

  const gameId = Number(id);
  if (!Number.isSafeInteger(gameId)) notFound();
  const card = await loadGameCard(gameId);
  if (!card) notFound();
  const active = TABS.find((candidate) => candidate.key === tab)?.key ?? "pamati";
  const { game } = card;
  const hasSources = card.sources.length > 0;

  return (
    <div>
      <h1 className="mb-1 text-2xl font-extrabold text-club-navy">{card.home.name} — {card.away.name}</h1>
      <p className="mb-4 text-sm text-slate-500">
        {card.championship.name} · {formatFullDate(game.date)} {game.startTime} · {card.venue.name}
      </p>
      {card.warnings.length > 0 && (
        <ul aria-label="Brīdinājumi" className="mb-4 flex flex-col gap-1 rounded-xl border-l-4 border-amber-500 bg-amber-500/10 p-3 text-sm text-club-navy">
          {card.warnings.map((warning) => <li key={warning.key}>🟠 {warning.text}</li>)}
        </ul>
      )}
      <AdminTabs active={active} tabs={TABS.map((candidate) => ({ ...candidate, href: `/admin/speles/${game.id}?tab=${candidate.key}` }))} />
      {active === "pamati" && (
        <div className="flex flex-col gap-10">
          <GameForm
            // The saved values are the form's starting point, so a save shows what is stored.
            key={JSON.stringify(formValues(card))}
            choices={await loadGameFormChoices()}
            game={{ id: game.id, values: formValues(card) }}
            venueExcludeKey={`game-${game.id}`}
          />
          <div className="flex max-w-2xl items-center justify-between gap-3 rounded-xl bg-white p-4 shadow-sm">
            <span className="text-sm text-club-navy">
              Dzēst spēli.{" "}
              {hasSources && <span className="font-semibold text-club-red">Šo spēli ielādējis avots: izdzēsta tā atgriezīsies nākamajā pārbaudē, labāk to atzīmēt kā „Atcelta”.</span>}
            </span>
            <RefusableDeleteButton
              action={deleteGame.bind(null, game.id)}
              confirmMessage={hasSources
                ? `Spēli "${card.home.name} — ${card.away.name}" ielādējis avots, un tā atgriezīsies nākamajā pārbaudē. Labāk to atzīmēt kā „Atcelta”. Dzēst tomēr?`
                : `Dzēst spēli "${card.home.name} — ${card.away.name}" ar tās protokolu?`}
            />
          </div>
        </div>
      )}
      {active === "protokols" && <ProtocolTab card={card} />}
      {active === "sastavs" && <LineupTab card={card} />}
      {active === "vadiba" && (
        <StaffEditor
          gameId={game.id}
          sides={ourSides(card).map((side) => ({ side: side.side, name: side.name, rows: card.staff.filter((row) => row.side === side.side) }))}
          staffChoices={await loadStaffChoices()}
          referees={card.referees}
        />
      )}
      {active === "avoti" && <SourcesTab card={card} />}
      {active === "vesture" && <RecordHistory rows={await loadRecordHistory(games, game.id)} />}
    </div>
  );
}

function ourSides(card: GameCard) {
  return [
    { side: "home" as const, name: card.home.name, entryId: card.home.entryId },
    { side: "away" as const, name: card.away.name, entryId: card.away.entryId },
  ].filter((side) => side.entryId !== null);
}

function ProtocolTab({ card }: { card: GameCard }) {
  const inLineup = new Set(card.lineups.map((row) => row.playerId));
  const rosterOnly = new Map<number, { id: number; name: string }>();
  for (const row of card.rosters) if (!inLineup.has(row.playerId)) rosterOnly.set(row.playerId, { id: row.playerId, name: row.name });
  // A player an event already names stays selectable when editing it, even if he left the lineup and the rosters.
  const rosterIds = new Set(card.rosters.map((row) => row.playerId));
  const namedIds = card.events.flatMap((event) => [event.playerId, event.secondPlayerId])
    .filter((playerId): playerId is number => playerId !== null && !inLineup.has(playerId) && !rosterIds.has(playerId));
  return (
    <ProtocolEditor
      gameId={card.game.id}
      otherPlayers={[...new Set(namedIds)].map((playerId) => ({ id: playerId, name: card.playerName(playerId) }))}
      home={{ name: card.home.name, isOurs: card.home.entryId !== null }}
      away={{ name: card.away.name, isOurs: card.away.entryId !== null }}
      events={card.events}
      lineupPlayers={card.lineups.map((row) => ({ id: row.playerId, name: row.name }))}
      rosterPlayers={[...rosterOnly.values()].sort((a, b) => a.name.localeCompare(b.name, "lv"))}
    />
  );
}

async function LineupTab({ card }: { card: GameCard }) {
  return (
    <LineupEditor
      gameId={card.game.id}
      sides={ourSides(card).map((side) => ({
        side: side.side,
        name: side.name,
        rows: card.lineups.filter((row) => row.side === side.side),
        roster: card.rosters.filter((row) => row.entryId === side.entryId)
          .map((row) => ({ id: row.playerId, name: row.name, number: row.number }))
          .sort((a, b) => a.name.localeCompare(b.name, "lv")),
      }))}
      clubPlayers={await loadClubPlayerChoices()}
    />
  );
}

function SourcesTab({ card }: { card: GameCard }) {
  return (
    <div>
      <table className="w-full overflow-hidden rounded-xl bg-white text-left text-sm shadow-sm">
        <thead>
          <tr className="border-b border-slate-200 text-slate-400">
            <th className="p-4 font-semibold">Avots</th>
            <th className="p-4 font-semibold">Numurs avotā</th>
            <th className="p-4 font-semibold">Protokols</th>
            <th className="p-4 font-semibold">Pēdējoreiz redzēta</th>
            <th className="p-4" />
          </tr>
        </thead>
        <tbody>
          {card.sources.map((source) => (
            <tr key={source.id} className="border-b border-slate-100 last:border-0">
              <td className="p-4 font-semibold text-club-navy">
                {sourceTypeLabel(source.type)} · {source.entryName}
                {!source.isEnabled && <span className="ml-2 text-xs font-normal text-slate-400">izslēgts</span>}
              </td>
              <td className="p-4 text-slate-500">{source.externalId ?? "—"}</td>
              <td className="p-4">
                {source.url
                  ? <a href={source.url} target="_blank" rel="noreferrer" className="font-semibold text-club-navy hover:underline">{sourceTypeLabel(source.type)} protokols</a>
                  : <span className="text-slate-400">—</span>}
              </td>
              <td className="p-4 text-slate-500">{RIGA_DATE_TIME.format(new Date(source.lastSeenAt))}</td>
              <td className="p-4 text-right">
                {/* Un-linking is for a game that vanished from its source; the check that finds that comes with the sync. */}
                <button type="button" disabled title="Pieejams, kad avots ziņo, ka spēle no tā pazudusi (ielāde vēl nav ieslēgta)" className="rounded-lg border border-slate-200 px-2 py-1.5 text-xs font-semibold text-slate-400">
                  Atsaistīt
                </button>
              </td>
            </tr>
          ))}
          {card.sources.length === 0 && (
            <tr>
              <td colSpan={5} className="p-8 text-center text-slate-400">Šo spēli neviens avots neredz — tā ievadīta ar roku.</td>
            </tr>
          )}
        </tbody>
      </table>
    </div>
  );
}
