import { notFound } from "next/navigation";

import { AdminTabs } from "@/components/admin/admin-tabs";
import { AliasesEditor } from "@/components/admin/aliases-editor";
import { GameLinesTable } from "@/components/admin/game-lines-table";
import { RecordHistory } from "@/components/admin/record-history";
import { DeleteAction } from "@/components/admin/delete-action";
import { MainChangeWarning } from "@/components/admin/main-change-warning";
import { TextLink } from "@/components/admin/text-link";
import { HelpTip } from "@/components/admin/help-tip";
import { db } from "@/db/client";
import { entries } from "@/db/schema";
import { loadTeamOptions } from "@/lib/admin-club-data";
import { currentDeleteBlocker } from "@/lib/admin-delete-blockers";
import { loadUnfinishedConnections } from "@/lib/admin-sync-data";
import { loadRecordHistory } from "@/lib/admin-record-history";
import { requireAdmin } from "@/lib/admin-session";
import { mainChangeOf, readHomeState } from "@/lib/home-championship-server";
import { HOME_SPORT_KEY } from "@/lib/rules/home-championship";
import { loadEntryCard, loadEntryGames, loadEntryRoster, loadEntrySources, loadMoveChoices, loadUnlinkedEntryTeams } from "@/lib/admin-sports-data";
import { loadEntryGuestFigures } from "@/lib/admin-season-stats";
import { countEntryTabs } from "@/lib/admin-tab-counts";
import { compareLatvian } from "@/lib/ordering";
import { minBirthYear } from "@/lib/rules/warnings";

import { addEntryAlias, deleteEntry, deleteEntryAlias } from "../../actions";
import { entryRosterVersion } from "../../entry-roster-writes";
import { EntryForm } from "./entry-form";
import { EntryRosterEditor } from "./entry-roster-editor";
import { AddToTeamRoster } from "./entry-team-roster";
import { MoveEntryForm } from "./move-entry-form";
import { SourcesEditor } from "./sources-editor";

const TABS = [
  { key: "pamati", label: "Pamati" },
  { key: "pieteikums", label: "Pieteikums" },
  { key: "avoti", label: "Avoti" },
  { key: "speles", label: "Spēles" },
  { key: "varianti", label: "Varianti" },
  { key: "vesture", label: "Vēsture" },
] as const;

export default async function AdminEntryCardPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ tab?: string }>;
}) {
  await requireAdmin();
  const [{ id }, { tab }] = await Promise.all([params, searchParams]);
  const entryId = Number(id);
  if (!Number.isSafeInteger(entryId)) notFound();
  const entry = await loadEntryCard(entryId);
  if (!entry) notFound();
  const active = TABS.find((candidate) => candidate.key === tab)?.key ?? "pamati";
  const counted = await countEntryTabs(entry.id);
  const tabCounts: Partial<Record<(typeof TABS)[number]["key"], number>> = {
    pieteikums: counted.roster, avoti: counted.sources, speles: entry.gameCount, varianti: entry.aliases.length,
  };

  return (
    <div>
      <h1 className="mb-1 text-2xl font-extrabold text-fg">{entry.name}</h1>
      <p className="mb-4 text-sm text-fg-subtle">
        <TextLink href={`/admin/cempionati/${entry.championshipId}`} className="font-semibold text-fg">{entry.championshipName}</TextLink>
        {" "}· {entry.sportName} · {entry.seasonName}
        {" "}· <TextLink href={`/admin/cempionati/pieteikums/${entry.id}/statistika`} className="font-semibold">Sezonas statistika</TextLink>
      </p>
      {(await loadUnlinkedEntryTeams(entry)).map((team) => (
        <p key={team.teamId} role="status" className="mb-4 rounded-lg bg-warning-soft px-3 py-2 text-sm text-fg">
          Pieteikumā ir spēlētāji no komandas <strong>{team.teamName}</strong>, bet tā nav atzīmēta: {team.playerNames.join(", ")}.
          Šīs spēles nav tās filtrā un kalendārā.{" "}
          <TextLink href={`/admin/cempionati/pieteikums/${entry.id}?tab=pamati`} className="font-semibold">Atzīmēt cilnē Pamati</TextLink>
        </p>
      ))}
      <AdminTabs
        active={active}
        tabs={TABS.map((candidate) => ({
          ...candidate,
          href: `/admin/cempionati/pieteikums/${entry.id}?tab=${candidate.key}`,
          count: tabCounts[candidate.key],
        }))}
      />
      {active === "pamati" && <EntryBasics entry={entry} />}
      {active === "pieteikums" && <EntryRosterTab entry={entry} />}
      {active === "avoti" && <SourcesTab entryId={entry.id} />}
      {active === "speles" && <GameLinesTable games={await loadEntryGames(entry.id)} empty="Šim pieteikumam vēl nav spēļu." />}
      {active === "varianti" && (
        <div>
          <p className="mb-3 text-xs text-fg-subtle">Kā avoti raksta šo pieteikumu un tā numurs avotā; tie ir unikāli šī čempionāta ietvaros.</p>
          <AliasesEditor help={<HelpTip topic="entry.aliases" label="Varianti" />} aliases={entry.aliases} addAction={addEntryAlias.bind(null, entry.id)} deleteAction={deleteEntryAlias} />
        </div>
      )}
      {active === "vesture" && <RecordHistory card={{ table: "entries", key: String(entry.id) }} rows={await loadRecordHistory(entries, entry.id)} />}
    </div>
  );
}

/** Pieteikums: the roster, and above it the way to put its "viesis" players into a linked team's roster. */
async function EntryRosterTab({ entry }: { entry: NonNullable<Awaited<ReturnType<typeof loadEntryCard>>> }) {
  const [rows, teamOptions] = await Promise.all([
    loadEntryRoster({ id: entry.id, seasonId: entry.seasonId, sportId: entry.sportId, teamIds: entry.teamIds }), loadTeamOptions(),
  ]);
  const guestRows = rows.filter((row) => row.isGuest);
  const figures = new Map((await loadEntryGuestFigures(entry.id, guestRows.map((row) => row.player.id))).map((figure) => [figure.playerId, figure]));
  // Most games first (the club's own come first), then by name.
  const guests = guestRows.map((row) => ({
    id: row.player.id, name: row.player.name, birthdate: row.player.birthdate, isExternal: row.player.status === "external",
    isHidden: !row.player.isVisible, games: figures.get(row.player.id)?.games ?? 0, isKnown: figures.get(row.player.id)?.isKnown ?? false,
  })).sort((a, b) => b.games - a.games || compareLatvian(a.name, b.name));
  const teams = teamOptions.filter((team) => entry.teamIds.includes(team.id)).map((team) => ({
    id: team.id, name: team.name, minBirthYear: minBirthYear(team.name, entry.seasonName, new Date().getFullYear()),
  }));
  return (
    <>
      <AddToTeamRoster entryId={entry.id} seasonName={entry.seasonName} guests={guests} teams={teams} />
      <EntryRosterEditor entryId={entry.id} rows={rows.map((row) => ({ ...row, version: entryRosterVersion(row) }))} />
    </>
  );
}

/** A source that already worked cannot be deleted; its card says so before the admin presses anything. */
async function SourcesTab({ entryId }: { entryId: number }) {
  const unfinished = await loadUnfinishedConnections();
  const sources = await Promise.all((await loadEntrySources(entryId)).map(async (source) => ({
    ...source, unfinished: unfinished.includes(source.id), deleteBlocked: await currentDeleteBlocker("source", source.id),
  })));
  return <SourcesEditor entryId={entryId} sources={sources} />;
}

async function EntryBasics({ entry }: { entry: NonNullable<Awaited<ReturnType<typeof loadEntryCard>>> }) {
  const [teams, moveChoices, deleteBlocked, home] = await Promise.all([
    loadTeamOptions(), loadMoveChoices(entry.championshipId, entry.sportId), currentDeleteBlocker("entry", entry.id), readHomeState(db),
  ]);
  // What each of the windows below would do to the homepage's main championship.
  const mainTeamId = home.data.sports.find((sport) => sport.key === HOME_SPORT_KEY)?.mainTeamId ?? null;
  const mainIfUnlinked = mainTeamId !== null && entry.teamIds.includes(mainTeamId)
    ? mainChangeOf(home, { kind: "entryTeams", entryId: entry.id, teamIds: entry.teamIds.filter((id) => id !== mainTeamId) })
    : null;
  const mainIfDeleted = mainChangeOf(home, { kind: "entryRemoved", entryId: entry.id });
  const mainIfMoved = Object.fromEntries(moveChoices.flatMap((choice) => {
    const change = mainChangeOf(home, { kind: "entryMoved", entryId: entry.id, championshipId: choice.id });
    return change ? [[choice.id, change]] : [];
  }));
  return (
    <div>
      <EntryForm
        key={entry.teamIds.join(",")} entry={entry} teams={teams} championshipSportId={entry.sportId}
        mainIfUnlinked={mainIfUnlinked && mainTeamId !== null ? { teamId: mainTeamId, change: mainIfUnlinked } : null}
      />
      <MoveEntryForm entryId={entry.id} championshipName={entry.championshipName} hasGames={entry.gameCount > 0} choices={moveChoices} mainIfMoved={mainIfMoved} />
      <div className="mt-10 flex max-w-md items-center justify-between gap-3 rounded-xl bg-surface p-4 shadow-sm">
        <span className="text-sm text-fg">Dzēst pieteikumu (tikai bez spēlēm un bez avotiem, kas jau strādājuši)</span>
        <DeleteAction
          action={deleteEntry.bind(null, entry.id)}
          title={`Dzēst pieteikumu „${entry.name}”?`}
          what={<>
            Kopā tiek dzēsti tā sastāvs, saistītās komandas, varianti un avoti.
            {mainIfDeleted && <MainChangeWarning change={mainIfDeleted} />}
          </>}
          blocked={deleteBlocked}
        />
      </div>
    </div>
  );
}
