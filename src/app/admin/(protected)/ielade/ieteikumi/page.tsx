import { AdminSwitch } from "@/components/admin/admin-switch";
import { TableScroll } from "@/components/admin/table-scroll";
import { ProposalsBoard } from "@/components/admin/sync/proposals-board";
import { RunButton } from "@/components/admin/sync/run-button";
import { TextLink } from "@/components/admin/text-link";
import { HelpTip } from "@/components/admin/help-tip";
import { requireAdmin } from "@/lib/admin-session";
import { CLOSED_LIMIT, countClosedLists, countOpenProposals, loadClosedProposals, loadSuggestionBoard } from "@/lib/admin-sync-data";
import { KIND_TITLES } from "@/lib/admin-sync/cards";
import { MANUAL_SOURCE_HINT } from "@/lib/admin-sync/manual-source-hint";
import { formatRunTime, PROPOSAL_STATUS_LABELS } from "@/lib/admin-sync/run-format";
import { sourceTypeLabel } from "@/lib/source-types";
import { readIgnoredGames } from "@/lib/sync/ignored-games";

import { reopenRejected, restoreDeletedGame } from "../actions";
import { IeladeTabs } from "../ielade-tabs";

// Ielāde → Ieteikumi: what the sync would change but left to the admin (a value the admin edited, a late change,
// disagreeing connections, a changed protocol, a game gone from the source, a new logo). «Slēgtie» are the answered,
// rejected and outdated ones; a rejected one can be opened again («Atvērt no jauna»). «Dzēstās spēles» are the games the admin deleted that the sync does not create again;
// «Atgriezt» forgets one, so the next run creates it.

const LISTS = [
  { key: "atverti", label: "Atvērtie", href: "/admin/ielade/ieteikumi" },
  { key: "slegti", label: "Slēgtie", href: "/admin/ielade/ieteikumi?tab=slegti" },
  { key: "dzestas", label: "Dzēstās spēles", href: "/admin/ielade/ieteikumi?tab=dzestas" },
] as const;

export default async function SuggestionsPage({ searchParams }: { searchParams: Promise<{ tab?: string }> }) {
  await requireAdmin();
  const { tab } = await searchParams;
  const active = LISTS.find((list) => list.key === tab)?.key ?? "atverti";
  const [open, other] = await Promise.all([countOpenProposals(), countClosedLists()]);
  const numbers = {
    atverti: { count: open.suggestions, attention: true },
    slegti: { count: other.closed },
    dzestas: { count: other.deletedGames },
  };
  return (
    <div className="max-w-5xl">
      <h1 className="mb-1 text-2xl font-extrabold text-club-navy">Ielāde</h1>
      <IeladeTabs active="ieteikumi" />
      <AdminSwitch
        label="Ieteikumu saraksts"
        active={active}
        items={LISTS.map((list) => ({ ...list, ...numbers[list.key] }))}
      />
      {active === "slegti" ? <ClosedList /> : active === "dzestas" ? <DeletedGamesList /> : <OpenBoard />}
    </div>
  );
}

async function DeletedGamesList() {
  const rows = await readIgnoredGames();
  return (
    <>
      <p className="mb-3 text-sm text-slate-500">Ielāde neveido šīs spēles, jo administrators tās izdzēsa. «Atgriezt» — nākamā ielāde spēli izveidos no jauna; {MANUAL_SOURCE_HINT}.</p>
      <TableScroll>
        <table className="w-full overflow-hidden rounded-xl bg-white text-left text-sm shadow-sm">
          <thead>
            <tr className="border-b border-slate-200 text-slate-400">
              <th className="p-3 font-semibold">Spēle</th><th className="p-3 font-semibold">Avots</th><th className="p-3 font-semibold">Numurs</th>
              <th className="p-3 font-semibold"><span className="whitespace-nowrap">Izdzēsta <HelpTip topic="suggestions.deletedGames" label="Izdzēsta" /></span></th><th className="p-3" />
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => (
              <tr key={row.id} className="border-b border-slate-100 align-top last:border-0">
                <td className="p-3 text-club-navy">{row.label}</td>
                <td className="p-3 text-slate-500">{sourceTypeLabel(row.sourceType)}</td>
                <td className="p-3 text-slate-500">{row.externalId}</td>
                <td className="whitespace-nowrap p-3 text-slate-500">{formatRunTime(row.createdAt)}</td>
                <td className="p-3 text-right"><RunButton
                    label="Atgriezt" pendingLabel="Atgriež..." quiet action={restoreDeletedGame.bind(null, row.id)}
                    confirm={{ title: `Atgriezt spēli „${row.label}”?`, text: `Nākamā ielāde šo spēli izveidos no jauna; ${MANUAL_SOURCE_HINT}.` }}
                  /></td>
              </tr>
            ))}
            {rows.length === 0 && <tr><td colSpan={5} className="p-8 text-center text-slate-400">Dzēstu spēļu nav.</td></tr>}
          </tbody>
        </table>
      </TableScroll>
    </>
  );
}

async function OpenBoard() {
  const { cards, options } = await loadSuggestionBoard();
  return <ProposalsBoard cards={cards} options={options} batch={false} empty="Atvērtu ieteikumu nav." />;
}

async function ClosedList() {
  const rows = await loadClosedProposals();
  return (
    <>
    {rows.length === CLOSED_LIMIT && <p className="mb-3 text-sm text-slate-500">Rādīti pēdējie {CLOSED_LIMIT}.</p>}
      <TableScroll>
        <table className="w-full overflow-hidden rounded-xl bg-white text-left text-sm shadow-sm">
          <thead>
            <tr className="border-b border-slate-200 text-slate-400">
              <th className="p-3 font-semibold"><span className="whitespace-nowrap">Kad <HelpTip topic="suggestions.closed" label="Kad" /></span></th><th className="p-3 font-semibold">Kas</th><th className="p-3 font-semibold">Stāvoklis</th><th className="p-3" />
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => (
              <tr key={row.id} className="border-b border-slate-100 align-top last:border-0">
                <td className="whitespace-nowrap p-3 text-slate-500">{formatRunTime(row.resolvedAt ?? row.lastSeenAt)}</td>
                <td className="p-3 text-club-navy">
                  {KIND_TITLES[row.kind]}
                  {row.subject && <span className="block font-semibold">{[row.subject.name, ...row.subject.facts].filter(Boolean).join(" · ")}</span>}
                  <span className="block text-xs text-slate-500">{[row.message, row.connection].filter(Boolean).join(" · ")}</span>
                  {row.gameId !== null && <TextLink href={`/admin/zurnals?tabula=games&ieraksts=${row.gameId}`} className="text-xs font-semibold text-club-red">Spēles žurnāls</TextLink>}
                </td>
                <td className="p-3 text-slate-500">{PROPOSAL_STATUS_LABELS[row.status] ?? row.status}</td>
                <td className="p-3 text-right">
                  {row.status === "rejected" && <RunButton
                    label="Atvērt no jauna" pendingLabel="Atver..." quiet action={reopenRejected.bind(null, { proposalId: row.id, version: row.version })}
                    confirm={{ title: "Atvērt no jauna?", text: `${KIND_TITLES[row.kind]}: jautājums atkal būs atvērto sarakstā.` }}
                  />}
                </td>
              </tr>
            ))}
            {rows.length === 0 && <tr><td colSpan={4} className="p-8 text-center text-slate-400">Slēgtu ieteikumu vēl nav.</td></tr>}
          </tbody>
        </table>
      </TableScroll>
    </>
  );
}
