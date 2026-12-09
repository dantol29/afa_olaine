import { notFound } from "next/navigation";

import { AdminLink } from "@/components/admin/admin-link";
import { AdminTabs } from "@/components/admin/admin-tabs";
import { RecordHistory } from "@/components/admin/record-history";
import { db } from "@/db/client";
import { championships } from "@/db/schema";
import { loadRecordHistory } from "@/lib/admin-record-history";
import { championshipHasGames, loadChampionshipCard, loadSeasonChoices } from "@/lib/admin-sports-data";
import { sourceTypeLabel } from "@/lib/source-types";

import { ChampionshipForm } from "./championship-form";
import { NewEntryForm } from "./new-entry-form";

const TABS = [
  { key: "pamati", label: "Pamati" },
  { key: "vesture", label: "Vēsture" },
] as const;

export default async function AdminChampionshipCardPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ tab?: string; sezona?: string }>;
}) {
  const [{ id }, { tab, sezona }] = await Promise.all([params, searchParams]);
  const seasons = await loadSeasonChoices();
  if (id === "new") return <ChampionshipForm mode="create" seasons={seasons} seasonId={Number(sezona) || null} />;

  const championshipId = Number(id);
  if (!Number.isSafeInteger(championshipId)) notFound();
  const championship = await loadChampionshipCard(championshipId);
  if (!championship) notFound();
  const active = TABS.find((candidate) => candidate.key === tab)?.key ?? "pamati";

  return (
    <div>
      <h1 className="mb-1 text-2xl font-extrabold text-club-navy">{championship.name}</h1>
      <p className="mb-4 text-sm text-slate-500">
        {championship.sportName} · {championship.seasonName}
        {!championship.isCurrent && " · neaktuāls"}
        {championship.isFriendly && " · draudzības"}
      </p>
      <AdminTabs active={active} tabs={TABS.map((candidate) => ({ ...candidate, href: `/admin/cempionati/${championship.id}?tab=${candidate.key}` }))} />
      {active === "pamati" && (
        <div className="flex flex-col gap-10">
          <ChampionshipForm mode="edit" championship={championship} seasons={seasons} hasGames={await championshipHasGames(db, championship.id)} />
          <section aria-labelledby="entries-title">
            <h2 id="entries-title" className="mb-3 text-lg font-bold text-club-navy">Pieteikumi</h2>
            <table className="w-full overflow-hidden rounded-xl bg-white text-left text-sm shadow-sm">
              <thead>
                <tr className="border-b border-slate-200 text-slate-400">
                  <th className="p-4 font-semibold">Pieteikums</th>
                  <th className="p-4 font-semibold">Kluba komandas</th>
                  <th className="p-4 font-semibold">Sastāvā</th>
                  <th className="p-4 font-semibold">Avoti</th>
                </tr>
              </thead>
              <tbody>
                {championship.entries.map((entry) => (
                  <tr key={entry.id} className="border-b border-slate-100 last:border-0">
                    <td className="p-4 font-semibold text-club-navy">
                      <AdminLink href={`/admin/cempionati/pieteikums/${entry.id}`} className="hover:underline">{entry.name}</AdminLink>
                    </td>
                    <td className="p-4 text-slate-500">{entry.teams.join(", ") || "—"}</td>
                    <td className="p-4 text-slate-500">{entry.roster}</td>
                    <td className="p-4 text-slate-500">
                      {entry.sources.map((source) => `${sourceTypeLabel(source.type)}${source.isEnabled ? "" : " (izslēgts)"}`).join(", ") || "—"}
                    </td>
                  </tr>
                ))}
                {championship.entries.length === 0 && (
                  <tr>
                    <td colSpan={4} className="p-8 text-center text-slate-400">Vēl nav neviena pieteikuma.</td>
                  </tr>
                )}
              </tbody>
            </table>
            <NewEntryForm championshipId={championship.id} />
          </section>
        </div>
      )}
      {active === "vesture" && <RecordHistory rows={await loadRecordHistory(championships, championship.id)} />}
    </div>
  );
}
