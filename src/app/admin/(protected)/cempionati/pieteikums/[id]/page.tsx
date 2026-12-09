import { notFound } from "next/navigation";

import { AdminLink } from "@/components/admin/admin-link";
import { AdminTabs } from "@/components/admin/admin-tabs";
import { AliasesEditor } from "@/components/admin/aliases-editor";
import { GameLinesTable } from "@/components/admin/game-lines-table";
import { RecordHistory } from "@/components/admin/record-history";
import { RefusableDeleteButton } from "@/components/admin/refusable-delete-button";
import { entries } from "@/db/schema";
import { loadTeamOptions } from "@/lib/admin-club-data";
import { loadRecordHistory } from "@/lib/admin-record-history";
import { loadEntryCard, loadEntryGames, loadEntryRoster, loadEntrySources, loadMoveChoices } from "@/lib/admin-sports-data";

import { addEntryAlias, deleteEntry, deleteEntryAlias } from "../../actions";
import { EntryForm } from "./entry-form";
import { EntryRosterEditor } from "./entry-roster-editor";
import { MoveEntryForm } from "./move-entry-form";
import { SourcesEditor } from "./sources-editor";

const TABS = [
  { key: "pamati", label: "Pamati" },
  { key: "pieteikums", label: "Pieteikums" },
  { key: "avoti", label: "Avoti" },
  { key: "speles", label: "Spēles" },
  { key: "vesture", label: "Vēsture" },
] as const;

export default async function AdminEntryCardPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ tab?: string }>;
}) {
  const [{ id }, { tab }] = await Promise.all([params, searchParams]);
  const entryId = Number(id);
  if (!Number.isSafeInteger(entryId)) notFound();
  const entry = await loadEntryCard(entryId);
  if (!entry) notFound();
  const active = TABS.find((candidate) => candidate.key === tab)?.key ?? "pamati";

  return (
    <div>
      <h1 className="mb-1 text-2xl font-extrabold text-club-navy">{entry.name}</h1>
      <p className="mb-4 text-sm text-slate-500">
        <AdminLink href={`/admin/cempionati/${entry.championshipId}`} className="font-semibold text-club-navy hover:underline">{entry.championshipName}</AdminLink>
        {" "}· {entry.sportName} · {entry.seasonName}
      </p>
      <AdminTabs active={active} tabs={TABS.map((candidate) => ({ ...candidate, href: `/admin/cempionati/pieteikums/${entry.id}?tab=${candidate.key}` }))} />
      {active === "pamati" && <EntryBasics entry={entry} />}
      {active === "pieteikums" && (
        <EntryRosterEditor
          entryId={entry.id}
          rows={await loadEntryRoster({ id: entry.id, seasonId: entry.seasonId, sportId: entry.sportId, teamIds: entry.teamIds })}
        />
      )}
      {active === "avoti" && <SourcesEditor entryId={entry.id} sources={await loadEntrySources(entry.id)} />}
      {active === "speles" && <GameLinesTable games={await loadEntryGames(entry.id)} empty="Šim pieteikumam vēl nav spēļu." />}
      {active === "vesture" && <RecordHistory rows={await loadRecordHistory(entries, entry.id)} />}
    </div>
  );
}

async function EntryBasics({ entry }: { entry: NonNullable<Awaited<ReturnType<typeof loadEntryCard>>> }) {
  const [teams, moveChoices] = await Promise.all([loadTeamOptions(), loadMoveChoices(entry.championshipId)]);
  return (
    <div>
      <EntryForm key={entry.teamIds.join(",")} entry={entry} teams={teams} championshipSportId={entry.sportId} />
      <section aria-labelledby="entry-aliases-title" className="mt-10">
        <h2 id="entry-aliases-title" className="mb-1 text-lg font-bold text-club-navy">Varianti</h2>
        <p className="mb-3 text-xs text-slate-400">Kā avoti raksta šo pieteikumu un tā numurs avotā; tie ir unikāli šī čempionāta ietvaros.</p>
        <AliasesEditor aliases={entry.aliases} addAction={addEntryAlias.bind(null, entry.id)} deleteAction={deleteEntryAlias} />
      </section>
      <MoveEntryForm entryId={entry.id} hasGames={entry.gameCount > 0} choices={moveChoices} />
      <div className="mt-10 flex max-w-md items-center justify-between gap-3 rounded-xl bg-white p-4 shadow-sm">
        <span className="text-sm text-club-navy">Dzēst pieteikumu (tikai bez spēlēm un bez avotiem, kas jau strādājuši)</span>
        <RefusableDeleteButton action={deleteEntry.bind(null, entry.id)} confirmMessage={`Dzēst pieteikumu "${entry.name}"?`} />
      </div>
    </div>
  );
}
