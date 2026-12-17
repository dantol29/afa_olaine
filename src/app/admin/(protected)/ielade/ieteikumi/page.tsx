import { AdminSwitch } from "@/components/admin/admin-switch";
import { TableScroll } from "@/components/admin/table-scroll";
import { ProposalsBoard } from "@/components/admin/sync/proposals-board";
import { AppLink } from "@/components/app-link";
import { QUIET_BUTTON } from "@/components/admin/admin-dialog";
import { RunButton } from "@/components/admin/sync/run-button";
import { TextLink } from "@/components/admin/text-link";
import { HelpTip } from "@/components/admin/help-tip";
import { requireAdmin } from "@/lib/admin-session";
import { CLOSED_LIMIT, CLOSED_STATES, countClosedLists, type ClosedStateKey, countOpenProposals, loadClosedProposals, loadSuggestionBoard } from "@/lib/admin-sync-data";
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

/** The most rows one screen of the closed list holds: «Rādīt vēl» stops there, the state filter narrows further. */
const CLOSED_MAX = 5000;

function closedStateOf(value: string | undefined): ClosedStateKey | undefined {
  return value !== undefined && value in CLOSED_STATES ? (value as ClosedStateKey) : undefined;
}

function closedLimitOf(value: string | undefined): number {
  const asked = Number(value);
  return Number.isInteger(asked) && asked > CLOSED_LIMIT ? Math.min(asked, CLOSED_MAX) : CLOSED_LIMIT;
}

export default async function SuggestionsPage({ searchParams }: { searchParams: Promise<{ tab?: string; stavoklis?: string; limit?: string }> }) {
  await requireAdmin();
  const { tab, stavoklis, limit } = await searchParams;
  const active = LISTS.find((list) => list.key === tab)?.key ?? "atverti";
  const [open, other] = await Promise.all([countOpenProposals(), countClosedLists()]);
  const numbers = {
    atverti: { count: open.suggestions, attention: true },
    slegti: { count: other.closed },
    dzestas: { count: other.deletedGames },
  };
  return (
    <div className="max-w-5xl">
      <h1 className="mb-1 text-2xl font-extrabold text-fg">Ielāde</h1>
      <IeladeTabs active="ieteikumi" />
      <AdminSwitch
        label="Ieteikumu saraksts"
        active={active}
        items={LISTS.map((list) => ({ ...list, ...numbers[list.key] }))}
      />
      {active === "slegti" ? <ClosedList state={closedStateOf(stavoklis)} limit={closedLimitOf(limit)} counts={other} /> : active === "dzestas" ? <DeletedGamesList /> : <OpenBoard />}
    </div>
  );
}

async function DeletedGamesList() {
  const rows = await readIgnoredGames();
  return (
    <>
      <p className="mb-3 text-sm text-fg-subtle">Ielāde neveido šīs spēles, jo administrators tās izdzēsa. «Atgriezt» — nākamā ielāde spēli izveidos no jauna; {MANUAL_SOURCE_HINT}.</p>
      <TableScroll>
        <table className="w-full overflow-hidden rounded-xl bg-surface text-left text-sm shadow-sm">
          <thead>
            <tr className="border-b border-line-strong text-fg-subtle">
              <th className="p-3 font-semibold">Spēle</th><th className="p-3 font-semibold">Avots</th><th className="p-3 font-semibold">Numurs</th>
              <th className="p-3 font-semibold"><span className="whitespace-nowrap">Izdzēsta <HelpTip topic="suggestions.deletedGames" label="Izdzēsta" /></span></th><th className="p-3" />
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => (
              <tr key={row.id} className="border-b border-line align-top last:border-0">
                <td className="p-3 text-fg">{row.label}</td>
                <td className="p-3 text-fg-subtle">{sourceTypeLabel(row.sourceType)}</td>
                <td className="p-3 text-fg-subtle">{row.externalId}</td>
                <td className="whitespace-nowrap p-3 text-fg-subtle">{formatRunTime(row.createdAt)}</td>
                <td className="p-3 text-right"><RunButton
                    label="Atgriezt" pendingLabel="Atgriež..." quiet action={restoreDeletedGame.bind(null, row.id)}
                    confirm={{ title: `Atgriezt spēli „${row.label}”?`, text: `Nākamā ielāde šo spēli izveidos no jauna; ${MANUAL_SOURCE_HINT}.` }}
                  /></td>
              </tr>
            ))}
            {rows.length === 0 && <tr><td colSpan={5} className="p-8 text-center text-fg-subtle">Dzēstu spēļu nav.</td></tr>}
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

const CLOSED_HREF = "/admin/ielade/ieteikumi?tab=slegti";

async function ClosedList({ state, limit, counts }: { state: ClosedStateKey | undefined; limit: number; counts: Awaited<ReturnType<typeof countClosedLists>> }) {
  const rows = await loadClosedProposals({ state, limit });
  const total = state ? counts.byState[state] : counts.closed;
  const filters = [
    { key: "visi", label: "Visi", href: CLOSED_HREF, count: counts.closed },
    ...(Object.keys(CLOSED_STATES) as ClosedStateKey[]).map((key) => ({
      key, label: PROPOSAL_STATUS_LABELS[CLOSED_STATES[key]].replace(/^./, (letter) => letter.toUpperCase()), href: `${CLOSED_HREF}&stavoklis=${key}`, count: counts.byState[key],
    })),
  ];
  const moreHref = `${CLOSED_HREF}${state ? `&stavoklis=${state}` : ""}&limit=${Math.min(limit + CLOSED_LIMIT, CLOSED_MAX)}`;
  return (
    <>
    <p className="mb-2 text-sm text-fg-subtle">Stāvoklis</p>
    <AdminSwitch label="Stāvoklis" active={state ?? "visi"} items={filters} />
    {total > rows.length && <p className="mb-3 text-sm text-fg-subtle">Rādīti {rows.length} no {total}.</p>}
      <TableScroll>
        <table className="w-full overflow-hidden rounded-xl bg-surface text-left text-sm shadow-sm">
          <thead>
            <tr className="border-b border-line-strong text-fg-subtle">
              <th className="p-3 font-semibold"><span className="whitespace-nowrap">Kad <HelpTip topic="suggestions.closed" label="Kad" /></span></th><th className="p-3 font-semibold">Kas</th><th className="p-3 font-semibold">Stāvoklis</th><th className="p-3" />
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => (
              <tr key={row.id} className="border-b border-line align-top last:border-0">
                <td className="whitespace-nowrap p-3 text-fg-subtle">{formatRunTime(row.resolvedAt ?? row.lastSeenAt)}</td>
                <td className="p-3 text-fg">
                  {KIND_TITLES[row.kind]}
                  {row.subject && <span className="block font-semibold">{[row.subject.name, ...row.subject.facts].filter(Boolean).join(" · ")}</span>}
                  <span className="block text-xs text-fg-subtle">{[row.message, row.connection].filter(Boolean).join(" · ")}</span>
                  {row.gameId !== null && (
                    <span className="mt-1 flex flex-wrap gap-x-3">
                      <TextLink href={`/admin/speles/${row.gameId}`} className="text-xs font-semibold text-brand">Atvērt spēli</TextLink>
                      <TextLink href={`/admin/zurnals?tabula=games&ieraksts=${row.gameId}`} className="text-xs font-semibold text-brand">Spēles žurnāls</TextLink>
                    </span>
                  )}
                </td>
                <td className="p-3 text-fg-subtle">{PROPOSAL_STATUS_LABELS[row.status] ?? row.status}</td>
                <td className="p-3 text-right">
                  {row.status === "rejected" && <RunButton
                    label="Atvērt no jauna" pendingLabel="Atver..." quiet action={reopenRejected.bind(null, { proposalId: row.id, version: row.version })}
                    confirm={{ title: "Atvērt no jauna?", text: `${KIND_TITLES[row.kind]}: jautājums atkal būs atvērto sarakstā.` }}
                  />}
                </td>
              </tr>
            ))}
            {rows.length === 0 && <tr><td colSpan={4} className="p-8 text-center text-fg-subtle">Slēgtu ieteikumu vēl nav.</td></tr>}
          </tbody>
        </table>
      </TableScroll>
      {total > rows.length && rows.length < CLOSED_MAX && <p className="mt-4"><AppLink href={moreHref} className={QUIET_BUTTON}>Rādīt vēl {CLOSED_LIMIT}</AppLink></p>}
    </>
  );
}
