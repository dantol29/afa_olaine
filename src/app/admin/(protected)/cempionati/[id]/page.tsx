import { notFound } from "next/navigation";

import { AdminTabs } from "@/components/admin/admin-tabs";
import { TableScroll } from "@/components/admin/table-scroll";
import { RecordHistory } from "@/components/admin/record-history";
import { TextLink } from "@/components/admin/text-link";
import { HelpTip } from "@/components/admin/help-tip";
import { db } from "@/db/client";
import { championships } from "@/db/schema";
import { loadRecordHistory } from "@/lib/admin-record-history";
import { mainChangeOf, readHomeState } from "@/lib/home-championship-server";
import { requireAdmin } from "@/lib/admin-session";
import { championshipHasGames, loadChampionshipCard, loadLeagueLogoChoices, loadSeasonChoices } from "@/lib/admin-sports-data";
import { sourceTypeLabel } from "@/lib/source-types";

import { ChampionshipForm } from "./championship-form";
import { NewEntryForm } from "./new-entry-form";

const TABS = [
  { key: "pamati", label: "Pamati" },
  { key: "pieteikumi", label: "Pieteikumi" },
  { key: "vesture", label: "Vēsture" },
] as const;

export default async function AdminChampionshipCardPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ tab?: string; sezona?: string }>;
}) {
  await requireAdmin();
  const [{ id }, { tab, sezona }] = await Promise.all([params, searchParams]);
  const seasons = await loadSeasonChoices();
  if (id === "new") return <ChampionshipForm mode="create" seasons={seasons} seasonId={Number(sezona) || null} logos={await loadLeagueLogoChoices()} />;

  const championshipId = Number(id);
  if (!Number.isSafeInteger(championshipId)) notFound();
  const championship = await loadChampionshipCard(championshipId);
  if (!championship) notFound();
  const active = TABS.find((candidate) => candidate.key === tab)?.key ?? "pamati";

  return (
    <div>
      <h1 className="mb-1 text-2xl font-extrabold text-fg">{championship.name}</h1>
      <p className="mb-4 text-sm text-fg-subtle">
        {championship.sportName} · {championship.seasonName}
        {!championship.isCurrent && " · neaktuāls"}
        {championship.isFriendly && " · draudzības"}
        {championship.isScoreless && " · rezultātu neuzskaita"}
      </p>
      <AdminTabs
        active={active}
        tabs={TABS.map((candidate) => ({
          ...candidate,
          href: `/admin/cempionati/${championship.id}?tab=${candidate.key}`,
          count: candidate.key === "pieteikumi" ? championship.entries.length : undefined,
        }))}
      />
      {active === "pamati" && (
        <ChampionshipForm
          mode="edit" championship={championship} seasons={seasons} hasGames={await championshipHasGames(db, championship.id)} logos={await loadLeagueLogoChoices()}
          // Without «Aktuāls» or as friendly the championship cannot be the main one: the same change either way.
          mainIfDropped={mainChangeOf(await readHomeState(db), { kind: "championship", championshipId: championship.id, isCurrent: false })}
        />
      )}
      {active === "pieteikumi" && (
        <section aria-label="Pieteikumi">
          <TableScroll>
            <table className="w-full overflow-hidden rounded-xl bg-surface text-left text-sm shadow-sm">
              <thead>
                <tr className="border-b border-line-strong text-fg-subtle">
                  <th className="p-4 font-semibold"><span className="whitespace-nowrap">Pieteikums <HelpTip topic="championship.entriesTable" label="Pieteikums" /></span></th>
                  <th className="p-4 font-semibold">Kluba komandas</th>
                  <th className="p-4 font-semibold">Sastāvā</th>
                  <th className="p-4 font-semibold">Avoti</th>
                  <th className="p-4 font-semibold">Statistika</th>
                </tr>
              </thead>
              <tbody>
                {championship.entries.map((entry) => (
                  <tr key={entry.id} className="border-b border-line last:border-0">
                    <td className="p-4 font-semibold text-fg">
                      <TextLink href={`/admin/cempionati/pieteikums/${entry.id}`}>{entry.name}</TextLink>
                    </td>
                    <td className="p-4 text-fg-subtle">{entry.teams.join(", ") || "—"}</td>
                    <td className="p-4 text-fg-subtle">{entry.roster}</td>
                    <td className="p-4 text-fg-subtle">
                      {entry.sources.map((source) => `${sourceTypeLabel(source.type)}${source.isScheduled ? "" : " (tikai ar roku)"}`).join(", ") || "—"}
                    </td>
                    <td className="p-4">
                      <TextLink href={`/admin/cempionati/pieteikums/${entry.id}/statistika`}>Skatīt</TextLink>
                    </td>
                  </tr>
                ))}
                {championship.entries.length === 0 && (
                  <tr>
                    <td colSpan={5} className="p-8 text-center text-fg-subtle">Vēl nav neviena pieteikuma.</td>
                  </tr>
                )}
              </tbody>
            </table>
          </TableScroll>
          <NewEntryForm championshipId={championship.id} />
        </section>
      )}
      {active === "vesture" && <RecordHistory card={{ table: "championships", key: String(championship.id) }} rows={await loadRecordHistory(championships, championship.id)} />}
    </div>
  );
}
