import { AdminLink } from "@/components/admin/admin-link";
import { ProposalsBoard } from "@/components/admin/sync/proposals-board";
import { loadClosedProposals, loadSuggestionBoard } from "@/lib/admin-sync-data";
import { KIND_TITLES } from "@/lib/admin-sync/cards";
import { formatRunTime, PROPOSAL_STATUS_LABELS } from "@/lib/admin-sync/run-format";
import { cn } from "@/lib/utils";

import { IeladeTabs } from "../ielade-tabs";

// Ielāde → Ieteikumi: what the sync would change but left to the admin (a value the admin edited, a late change,
// disagreeing connections, a changed protocol, a game gone from the source, a new logo). «Slēgtie» are the answered,
// rejected and outdated ones.

export default async function SuggestionsPage({ searchParams }: { searchParams: Promise<{ tab?: string }> }) {
  const { tab } = await searchParams;
  const closed = tab === "slegti";
  return (
    <div className="max-w-5xl">
      <h1 className="mb-1 text-2xl font-extrabold text-club-navy">Ielāde</h1>
      <IeladeTabs active="ieteikumi" />
      <nav aria-label="Ieteikumu saraksts" className="mb-4 flex gap-4 text-sm font-semibold">
        <AdminLink href="/admin/ielade/ieteikumi" className={cn(closed ? "text-slate-400" : "text-club-navy underline")}>Atvērtie</AdminLink>
        <AdminLink href="/admin/ielade/ieteikumi?tab=slegti" className={cn(closed ? "text-club-navy underline" : "text-slate-400")}>Slēgtie</AdminLink>
      </nav>
      {closed ? <ClosedList /> : <OpenBoard />}
    </div>
  );
}

async function OpenBoard() {
  const { cards, options } = await loadSuggestionBoard();
  return <ProposalsBoard cards={cards} options={options} batch={false} empty="Atvērtu ieteikumu nav." />;
}

async function ClosedList() {
  const rows = await loadClosedProposals();
  return (
    <table className="w-full overflow-hidden rounded-xl bg-white text-left text-sm shadow-sm">
      <thead>
        <tr className="border-b border-slate-200 text-slate-400">
          <th className="p-3 font-semibold">Kad</th><th className="p-3 font-semibold">Kas</th><th className="p-3 font-semibold">Stāvoklis</th>
        </tr>
      </thead>
      <tbody>
        {rows.map((row) => (
          <tr key={row.id} className="border-b border-slate-100 align-top last:border-0">
            <td className="whitespace-nowrap p-3 text-slate-500">{formatRunTime(row.resolvedAt ?? row.lastSeenAt)}</td>
            <td className="p-3 text-club-navy">
              {KIND_TITLES[row.kind]}<span className="block text-xs text-slate-500">{row.message} · {row.connection}</span>
              {row.gameId !== null && <AdminLink href={`/admin/zurnals?tabula=games&ieraksts=${row.gameId}`} className="text-xs font-semibold text-club-red hover:underline">Spēles žurnāls</AdminLink>}
            </td>
            <td className="p-3 text-slate-500">{PROPOSAL_STATUS_LABELS[row.status] ?? row.status}</td>
          </tr>
        ))}
        {rows.length === 0 && <tr><td colSpan={3} className="p-8 text-center text-slate-400">Slēgtu ieteikumu vēl nav.</td></tr>}
      </tbody>
    </table>
  );
}
