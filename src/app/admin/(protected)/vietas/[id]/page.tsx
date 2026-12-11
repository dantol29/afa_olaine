import { notFound } from "next/navigation";

import { AdminTabs } from "@/components/admin/admin-tabs";
import { TableScroll } from "@/components/admin/table-scroll";
import { AliasesEditor } from "@/components/admin/aliases-editor";
import { GameLinesTable } from "@/components/admin/game-lines-table";
import { MergeForm } from "@/components/admin/merge-form";
import { RecordHistory } from "@/components/admin/record-history";
import { TextLink } from "@/components/admin/text-link";
import { HelpTip } from "@/components/admin/help-tip";
import { venues } from "@/db/schema";
import { loadRecordHistory } from "@/lib/admin-record-history";
import { requireAdmin } from "@/lib/admin-session";
import { loadVenueCard } from "@/lib/admin-sports-data";
import { formatFullDate } from "@/lib/date-display";

import { addVenueAlias, deleteVenueAlias, mergeVenue, planVenueMerge } from "../actions";
import { VenueForm } from "./venue-form";

const TABS = [
  { key: "pamati", label: "Pamati" },
  { key: "varianti", label: "Varianti" },
  { key: "speles", label: "Spēles" },
  { key: "notikumi", label: "Notikumi" },
  { key: "vesture", label: "Vēsture" },
] as const;

export default async function AdminVenueCardPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ tab?: string }>;
}) {
  await requireAdmin();
  const [{ id }, { tab }] = await Promise.all([params, searchParams]);
  if (id === "new") return <VenueForm mode="create" />;

  const venueId = Number(id);
  if (!Number.isSafeInteger(venueId)) notFound();
  const venue = await loadVenueCard(venueId);
  if (!venue) notFound();
  const active = TABS.find((candidate) => candidate.key === tab)?.key ?? "pamati";
  const tabCounts: Partial<Record<(typeof TABS)[number]["key"], number>> = {
    varianti: venue.aliases.length, speles: venue.games.length, notikumi: venue.events.length,
  };

  return (
    <div>
      <h1 className="mb-4 text-2xl font-extrabold text-club-navy">{venue.name}</h1>
      <AdminTabs
        active={active}
        tabs={TABS.map((candidate) => ({ ...candidate, href: `/admin/vietas/${venue.id}?tab=${candidate.key}`, count: tabCounts[candidate.key] }))}
      />
      {active === "pamati" && (
        <>
          <VenueForm mode="edit" venue={venue} />
          <MergeForm
            help={<HelpTip topic="venue.merge" label="Apvienot ar" />}
            recordName={venue.name}
            targets={venue.mergeTargets}
            plan={planVenueMerge.bind(null, venue.id)}
            merge={mergeVenue.bind(null, venue.id)}
          />
        </>
      )}
      {active === "varianti" && (
        <AliasesEditor help={<HelpTip topic="venue.aliases" label="Varianti" />} numbersUnused aliases={venue.aliases} addAction={addVenueAlias.bind(null, venue.id)} deleteAction={deleteVenueAlias} />
      )}
      {active === "speles" && <GameLinesTable games={venue.games} />}
      {active === "notikumi" && (
        <TableScroll size="plain">
          <table className="w-full overflow-hidden rounded-xl bg-white text-left text-sm shadow-sm">
            <thead>
              <tr className="border-b border-slate-200 text-slate-400">
                <th className="p-4 font-semibold">Datums</th>
                <th className="p-4 font-semibold">Notikums</th>
              </tr>
            </thead>
            <tbody>
              {venue.events.map((event) => (
                <tr key={event.id} className="border-b border-slate-100 last:border-0">
                  <td className="whitespace-nowrap p-4 text-slate-500">{formatFullDate(event.date)} {event.startTime}</td>
                  <td className="p-4 font-semibold text-club-navy">
                    <TextLink href={`/admin/events/${event.id}`}>{event.title}</TextLink>
                  </td>
                </tr>
              ))}
              {venue.events.length === 0 && (
                <tr>
                  <td colSpan={2} className="p-8 text-center text-slate-400">Notikumu nav.</td>
                </tr>
              )}
            </tbody>
          </table>
        </TableScroll>
      )}
      {active === "vesture" && <RecordHistory card={{ table: "venues", key: String(venue.id) }} rows={await loadRecordHistory(venues, venue.id)} />}
    </div>
  );
}
