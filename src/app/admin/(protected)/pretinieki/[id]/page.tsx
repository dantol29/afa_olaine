import { notFound } from "next/navigation";

import { AdminTabs } from "@/components/admin/admin-tabs";
import { AliasesEditor } from "@/components/admin/aliases-editor";
import { GameLinesTable } from "@/components/admin/game-lines-table";
import { MergeForm } from "@/components/admin/merge-form";
import { RecordHistory } from "@/components/admin/record-history";
import { HelpTip } from "@/components/admin/help-tip";
import { opponents } from "@/db/schema";
import { loadTeamOptions } from "@/lib/admin-club-data";
import { loadOurEntryChoices } from "@/lib/admin-our-entry-data";
import { loadRecordHistory } from "@/lib/admin-record-history";
import { requireAdmin } from "@/lib/admin-session";
import { loadOpponentCard, loadSportTabs } from "@/lib/admin-sports-data";

import { addOpponentAlias, deleteOpponentAlias, mergeOpponent, planOpponentMerge, planOurEntry, saveOurEntry } from "../actions";
import { OpponentForm } from "./opponent-form";
import { OurEntryForm } from "./our-entry-form";

const TABS = [
  { key: "pamati", label: "Pamati" },
  { key: "varianti", label: "Varianti" },
  { key: "speles", label: "Spēles" },
  { key: "musu", label: "Tā ir mūsu komanda" },
  { key: "vesture", label: "Vēsture" },
] as const;

export default async function AdminOpponentCardPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ tab?: string; veids?: string; cempionats?: string; pieteikums?: string }>;
}) {
  await requireAdmin();
  const [{ id }, { tab, veids, cempionats, pieteikums }] = await Promise.all([params, searchParams]);
  if (id === "new") return <OpponentForm mode="create" sports={await loadSportTabs()} sportId={Number(veids) || null} />;

  const opponentId = Number(id);
  if (!Number.isSafeInteger(opponentId)) notFound();
  const opponent = await loadOpponentCard(opponentId);
  if (!opponent) notFound();
  const active = TABS.find((candidate) => candidate.key === tab)?.key ?? "pamati";

  return (
    <div>
      <h1 className="mb-1 text-2xl font-extrabold text-club-navy">{opponent.name}</h1>
      <p className="mb-4 text-sm text-slate-500">{opponent.sportName}</p>
      <AdminTabs
        active={active}
        tabs={TABS.map((candidate) => ({
          ...candidate,
          href: `/admin/pretinieki/${opponent.id}?tab=${candidate.key}`,
          count: candidate.key === "varianti" ? opponent.aliases.length : candidate.key === "speles" ? opponent.games.length : undefined,
        }))}
      />
      {active === "pamati" && (
        <>
          <OpponentForm mode="edit" opponent={opponent} />
          <MergeForm
            help={<HelpTip topic="opponent.merge" label="Apvienot ar" />}
            recordName={opponent.name}
            targets={opponent.mergeTargets}
            plan={planOpponentMerge.bind(null, opponent.id)}
            merge={mergeOpponent.bind(null, opponent.id)}
          />
        </>
      )}
      {active === "varianti" && (
        <AliasesEditor help={<HelpTip topic="opponent.aliases" label="Varianti" />} aliases={opponent.aliases} addAction={addOpponentAlias.bind(null, opponent.id)} deleteAction={deleteOpponentAlias} />
      )}
      {active === "speles" && <GameLinesTable games={opponent.games} />}
      {active === "musu" && (
        <OurEntryForm
          opponentName={opponent.name}
          sportId={opponent.sportId}
          teams={await loadTeamOptions()}
          championships={await loadOurEntryChoices(opponent.id, opponent.sportId)}
          initialChampionshipId={Number(cempionats) || null}
          initialEntryId={Number(pieteikums) || null}
          plan={planOurEntry.bind(null, opponent.id)}
          save={saveOurEntry.bind(null, opponent.id)}
        />
      )}
      {active === "vesture" && <RecordHistory card={{ table: "opponents", key: String(opponent.id) }} rows={await loadRecordHistory(opponents, opponent.id)} />}
    </div>
  );
}
