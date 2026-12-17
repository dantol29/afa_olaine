import { notFound } from "next/navigation";

import { GamePageTextLink } from "@/components/admin/game-page-link";
import { AdminTabs } from "@/components/admin/admin-tabs";
import { TableScroll } from "@/components/admin/table-scroll";
import { RecordHistory } from "@/components/admin/record-history";
import { DeleteAction } from "@/components/admin/delete-action";
import { TEXT_LINK_CLASS, TextLink } from "@/components/admin/text-link";
import { HelpTip } from "@/components/admin/help-tip";
import { InternalOnlyNote } from "@/components/admin/internal-only-note";
import { PlannedEntryProvider } from "@/components/admin/planned-booking";
import { WeekCalendar } from "@/components/week-calendar";
import { getScheduleForWeekBrowsing } from "@/lib/calendar";
import { games } from "@/db/schema";
import { loadClubPlayerChoices, loadGameCard, loadGameFormChoices, loadStaffChoices, type GameCard } from "@/lib/admin-games-data";
import { copiedGameValues, copySourceId } from "@/lib/admin-copy";
import { loadRecordHistory } from "@/lib/admin-record-history";
import { requireAdmin } from "@/lib/admin-session";
import { RunButton } from "@/components/admin/sync/run-button";
import { formatFullDate } from "@/lib/date-display";
import { sourceTypeLabel } from "@/lib/source-types";
import { cn } from "@/lib/utils";

import { deleteGame, rereadProtocol } from "../actions";
import { gameVersion, sidesVersion } from "../game-writes";
import { deleteConsequence, deleteNote } from "../delete-texts";
import { eventVersion, gameStaffVersion, lineupVersion, refereeVersion } from "../protocol-writes";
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

/** The club's week under the game's form, so it is seen what is already taken; it follows the form's date. */
async function ClubWeek() {
  // The form works without it, so a failed read leaves an empty calendar.
  const events = await getScheduleForWeekBrowsing().catch(() => []);
  return (
    <section className="mt-10 min-w-0">
      <h2 className="mb-4 flex items-center gap-2 text-lg font-bold text-fg">
        Esošais grafiks (lai zinātu, kas jau ir aizņemts) <HelpTip topic="game.weekSchedule" label="Esošais grafiks" />
      </h2>
      <WeekCalendar events={events} />
    </section>
  );
}

export default async function AdminGameCardPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ tab?: string; kopija?: string }>;
}) {
  await requireAdmin();
  const [{ id }, query] = await Promise.all([params, searchParams]);
  const { tab } = query;
  if (id === "new") {
    const copyId = copySourceId(query);
    const [choices, source] = await Promise.all([loadGameFormChoices(), copyId === null ? null : loadGameCard(copyId)]);
    return (
      <PlannedEntryProvider>
        <GameForm key={copyId ?? "new"} choices={choices} copyOf={source ? copiedGameValues(formValues(source)) : undefined} />
        <ClubWeek />
      </PlannedEntryProvider>
    );
  }

  const gameId = Number(id);
  if (!Number.isSafeInteger(gameId)) notFound();
  const card = await loadGameCard(gameId);
  if (!card) notFound();
  const active = TABS.find((candidate) => candidate.key === tab)?.key ?? "pamati";
  const { game } = card;
  const ourSideKeys = new Set<string>(ourSides(card).map((side) => side.side));
  const tabCounts: Partial<Record<(typeof TABS)[number]["key"], number>> = {
    protokols: card.events.length,
    sastavs: card.lineups.filter((row) => ourSideKeys.has(row.side)).length,
    vadiba: card.staff.filter((row) => ourSideKeys.has(row.side)).length + card.referees.length,
    avoti: card.sources.length,
  };
  const origin = { numbered: card.sources.some((source) => source.externalId !== null), numberless: card.sources.some((source) => source.externalId === null) };

  return (
    <div>
      <h1 className="mb-1 text-2xl font-extrabold text-fg">{card.home.name} — {card.away.name}</h1>
      <p className="mb-4 text-sm text-fg-subtle">
        {card.championship.name} · {formatFullDate(game.date)} {game.startTime} · {card.venue.name}
      </p>
      <p className="mb-4"><GamePageTextLink gameId={game.id} /></p>
      {card.warnings.length > 0 && (
        <div className="mb-4 flex flex-col gap-1 rounded-xl border-l-4 border-warning bg-warning/10 p-3 text-sm text-fg">
          <ul aria-label="Brīdinājumi" className="flex flex-col gap-1">
            {card.warnings.map((warning) => <li key={warning.key}>🟠 {warning.text}</li>)}
          </ul>
          <p className="flex items-center gap-1 text-xs text-fg-subtle">Par brīdinājumiem <HelpTip topic="game.warnings" label="Brīdinājumi" /></p>
        </div>
      )}
      <AdminTabs
        active={active}
        tabs={TABS.map((candidate) => ({ ...candidate, href: `/admin/speles/${game.id}?tab=${candidate.key}`, count: tabCounts[candidate.key] }))}
      />
      {active === "pamati" && (
        <PlannedEntryProvider>
          <div className="flex flex-col gap-10">
            <GameForm
              // The saved values are the form's starting point, so a save shows what is stored.
              key={JSON.stringify([formValues(card), gameVersion(game)])}
              choices={await loadGameFormChoices()}
              game={{ id: game.id, version: gameVersion(game), values: formValues(card) }}
            swap={{
              version: sidesVersion(game),
              title: `Samainīt saimniekus un viesus: „${card.home.name} — ${card.away.name}” → „${card.away.name} — ${card.home.name}”?`,
              facts: {
                homeScore: game.homeScore, awayScore: game.awayScore, homePenalties: game.homePenalties, awayPenalties: game.awayPenalties,
                events: card.events.length, lineups: card.lineups.length, staff: card.staff.length, hasSources: card.sources.length > 0,
              },
            }}
            />
            <div className="flex max-w-2xl items-center justify-between gap-3 rounded-xl bg-surface p-4 shadow-sm">
              <span className="text-sm text-fg">
                Dzēst <span className="whitespace-nowrap">spēli. <HelpTip topic="games.delete" label="Dzēst spēli" /></span>{" "}
                {deleteNote(origin) !== null && <span className="font-semibold text-brand">{deleteNote(origin)}</span>}
              </span>
              <DeleteAction
                action={deleteGame.bind(null, game.id)}
                title={`Dzēst spēli „${card.home.name} — ${card.away.name}”?`}
                what={deleteConsequence(origin)}
              />
            </div>
          </div>
          <ClubWeek />
        </PlannedEntryProvider>
      )}
      {active === "protokols" && (
        <>
          <InternalOnlyNote className="mb-3">mājaslapa protokolu nerāda; no tā tikai mūsu spēlētāju vārti skaitās viņu profilos.</InternalOnlyNote>
          <ProtocolTab card={card} />
        </>
      )}
      {active === "sastavs" && (
        <>
          <InternalOnlyNote className="mb-3">spēles sastāvu mājaslapa nerāda.</InternalOnlyNote>
          <LineupTab card={card} />
        </>
      )}
      {active === "vadiba" && <InternalOnlyNote className="mb-3">spēles vadību un tiesnešus mājaslapa nerāda.</InternalOnlyNote>}
      {active === "vadiba" && (
        <StaffEditor
          gameId={game.id}
          sides={ourSides(card).map((side) => ({
            side: side.side,
            name: side.name,
            rows: card.staff.filter((row) => row.side === side.side).map((row) => ({ ...row, version: gameStaffVersion(row) })),
          }))}
          staffChoices={await loadStaffChoices()}
          referees={card.referees.map((row) => ({ ...row, version: refereeVersion(row) }))}
        />
      )}
      {active === "avoti" && <SourcesTab card={card} />}
      {active === "vesture" && <RecordHistory card={{ table: "games", key: String(game.id) }} rows={await loadRecordHistory(games, game.id)} />}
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
    <>
      {card.protocolManual && (
        <p className="mb-3 w-fit bg-warning-soft p-3 text-sm text-warning">
          <strong>Protokols labots ar roku.</strong>
          {card.sources.length > 0 && " Ielāde to vairs neaizstāj; atšķirības rāda Ieteikumos."}
        </p>
      )}
      <ProtocolEditor
        gameId={card.game.id}
        otherPlayers={[...new Set(namedIds)].map((playerId) => ({ id: playerId, name: card.playerName(playerId) }))}
        home={{ name: card.home.name, isOurs: card.home.entryId !== null }}
        away={{ name: card.away.name, isOurs: card.away.entryId !== null }}
        events={card.events.map((event) => ({ ...event, version: eventVersion(event) }))}
        lineupPlayers={card.lineups.map((row) => ({ id: row.playerId, name: row.name }))}
        rosterPlayers={[...rosterOnly.values()].sort((a, b) => a.name.localeCompare(b.name, "lv"))}
      />
    </>
  );
}

async function LineupTab({ card }: { card: GameCard }) {
  return (
    <LineupEditor
      gameId={card.game.id}
      sides={ourSides(card).map((side) => ({
        side: side.side,
        name: side.name,
        rows: card.lineups.filter((row) => row.side === side.side).map((row) => ({ ...row, version: lineupVersion(row) })),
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
      <TableScroll>
        <table className="w-full overflow-hidden rounded-xl bg-surface text-left text-sm shadow-sm">
          <thead>
            <tr className="border-b border-line-strong text-fg-subtle">
              <th className="p-4 font-semibold"><span className="whitespace-nowrap">Avots <HelpTip topic="game.sourcesTable" label="Avoti" /></span></th>
              <th className="p-4 font-semibold">Numurs avotā</th>
              <th className="p-4 font-semibold">Protokols</th>
              <th className="p-4 font-semibold">Pēdējoreiz redzēta</th>
            </tr>
          </thead>
          <tbody>
            {card.sources.map((source) => (
              <tr key={source.id} className="border-b border-line last:border-0">
                <td className="p-4 font-semibold text-fg">
                  <TextLink href={`/admin/cempionati/pieteikums/${source.entryId}?tab=avoti`}>{sourceTypeLabel(source.type)} · {source.entryName}</TextLink>
                  {!source.isScheduled && <span className="ml-2 text-xs font-normal text-fg-subtle">tikai ar roku</span>}
                </td>
                <td className="p-4 text-fg-subtle">{source.externalId ?? "—"}</td>
                <td className="p-4">
                  {source.url
                    ? <a href={source.url} target="_blank" rel="noreferrer" className={cn("font-semibold text-fg", TEXT_LINK_CLASS)}>{sourceTypeLabel(source.type)} protokols</a>
                    : <span className="text-fg-subtle">—</span>}
                </td>
                <td className="p-4 text-fg-subtle">{RIGA_DATE_TIME.format(new Date(source.lastSeenAt))}</td>
              </tr>
            ))}
            {card.sources.length === 0 && (
              <tr>
                <td colSpan={4} className="p-8 text-center text-fg-subtle">Šo spēli neviens avots neredz — tā ievadīta ar roku.</td>
              </tr>
            )}
          </tbody>
        </table>
      </TableScroll>
      {card.sources.length > 0 && (
        <div className="mt-3">
          <RunButton
            quiet label="Nolasīt protokolu vēlreiz" pendingLabel="Pieprasa..." action={rereadProtocol.bind(null, card.game.id)}
            confirm={{ title: "Nolasīt protokolu vēlreiz?", text: "Protokolu nolasīs nākamā ielāde; avotam «tikai ar roku» tā jāpalaiž pašam. Saglabāto protokolu tā pati nepārraksta: atšķirības piedāvā Ieteikumos." }}
          />
        </div>
      )}
    </div>
  );
}
