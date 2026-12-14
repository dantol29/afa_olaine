import { AdminLink } from "@/components/admin/admin-link";
import { ConnectionLink } from "@/components/admin/connection-link";
import { CountLabel } from "@/components/admin/count-label";
import { TextLink } from "@/components/admin/text-link";
import { RunAlert } from "@/components/admin/sync/run-alert";
import { GoalsCompareButton } from "@/components/admin/sync/goals-compare-button";
import { RunAllButton } from "@/components/admin/sync/run-all-button";
import { SyncStatsPanel } from "@/components/admin/sync/stats-panel";
import { WaitingGamesBlock } from "@/components/admin/sync/waiting-games-block";
import { HelpTip } from "@/components/admin/help-tip";
import { requireAdmin } from "@/lib/admin-session";
import { checkSections, type CheckSection } from "@/lib/admin-sync/questions";
import { countOpenProposals, loadConnectionRows, loadRunDetail, loadScheduledSources, loadSyncStats, loadUnfinishedConnections, loadWaitingGames, type RunDetail } from "@/lib/admin-sync-data";
import { describeRun, formatRunShort } from "@/lib/admin-sync/run-format";
import { runHref, sourceIdsOfHref } from "@/lib/admin-sync/run-href";
import { sourceTypeLabel } from "@/lib/source-types";

import { IeladeTabs } from "../ielade-tabs";
import { ConnectionResult } from "./connection-result";
import { Changes, Questions } from "./run-sections";
import { RunView } from "./run-view";

// Ielāde → Pārbaude: the questions left open (first while there are any), the connections, what the last run read, did
// and changed, and the statistics, closed. With ?run= the page of that one run, which follows it while it goes on.

type SearchParams = Record<string, string | string[] | undefined>;
const first = (value: string | string[] | undefined) => (Array.isArray(value) ? value[0] : value);
const asId = (value: string | undefined): number | null => (value !== undefined && /^\d+$/.test(value) ? Number(value) : null);

export default async function ParbaudePage({ searchParams }: { searchParams: Promise<SearchParams> }) {
  await requireAdmin();
  const params = await searchParams;
  const runId = asId(first(params.run));
  const [detail, connections, waiting] = await Promise.all([loadRunDetail(runId), loadConnectionRows(), loadWaitingGames()]);
  const header = (
    <>
      <h1 className="mb-1 text-2xl font-extrabold text-club-navy">Ielāde</h1>
      <IeladeTabs active="parbaude" />
    </>
  );
  // On the page of a run that is still going, the page itself shows it.
  const waitingBlock = (running: RunDetail | undefined) => waiting && (
    <WaitingGamesBlock
      waiting={waiting}
      sources={waiting.sourceIds.map((id) => {
        const connection = connections.find((candidate) => candidate.id === id);
        return { id, label: connection ? `${sourceTypeLabel(connection.type)} · ${connection.entryName}` : `avots ${id}` };
      })}
      runningHref={running?.going ? runHref(running.run.id, running.sourceIds) : null}
    />
  );
  if (runId !== null) {
    return (
      <div className="max-w-5xl">
        {header}
        {detail && !detail.going && waitingBlock(await loadRunDetail(null))}
        {detail ? <RunView detail={detail} planned={sourceIdsOfHref(first(params.avoti))} connections={connections} /> : (
          <p role="alert" className="rounded-xl bg-white p-8 text-center text-sm font-semibold text-club-red shadow-sm">
            Ielāde nav atrasta. <TextLink href="/admin/ielade/vesture" className="text-club-red">Uz vēsturi</TextLink>
          </p>
        )}
      </div>
    );
  }
  const [scheduled, stats, unfinished, open] = await Promise.all([loadScheduledSources(), loadSyncStats(), loadUnfinishedConnections(), countOpenProposals()]);

  // The latest load: its time stands once above the connections, and what it says of itself (not of one of them).
  const latest = detail && describeRun(detail.run, detail.sourceRows.length);
  const latestRowIds = new Set(detail?.sourceRows.map((row) => row.id));
  // Keyed, so that answering the last question moves the blocks without mounting them anew.
  const sections: Record<CheckSection, React.ReactNode> = {
    jautajumi: <Questions key="jautajumi" />,
    pieslegumi: (
        <section key="pieslegumi" aria-label="Pieslēgumi" className="mb-8">
          <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
            <h2 className="text-lg font-extrabold text-club-navy"><CountLabel label="Pieslēgumi" count={connections.length} /></h2>
            <RunAllButton sources={scheduled} />
          </div>
          <p className="mb-2 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-slate-500">
            <span className="inline-flex items-center gap-1">Pārbaudīt tagad <HelpTip topic="source.checkNow" label="Pārbaudīt tagad" /></span>
            <span className="inline-flex items-center gap-1">automātiski / tikai ar roku <HelpTip topic="source.scheduled" label="automātiski / tikai ar roku" /></span>
            <span className="inline-flex items-center gap-1">Salīdzināt vārtus ar LFF <HelpTip topic="check.compareGoals" label="Salīdzināt vārtus ar LFF" /></span>
          </p>
          <div className="mb-3 text-sm text-club-navy">
            <p className="font-semibold">
              {detail ? `Pēdējā ielāde: ${formatRunShort(detail.run.startedAt)}` : "Ielādes vēl nav bijušas."}
              {latest?.state && ` — ${latest.state}`}{" "}
              <HelpTip topic="ielade.runResult" label="Pēdējā ielāde" />
              {detail?.going && <> <TextLink href={runHref(detail.run.id)} className="font-semibold text-club-red">Skatīt gaitu</TextLink></>}
            </p>
            {latest?.trouble && <RunAlert>{latest.trouble}</RunAlert>}
            {latest?.letter && <RunAlert>{latest.letter} <HelpTip topic="run.mail" label="Vēstule" /></RunAlert>}
          </div>
          <ul className="divide-y divide-slate-100 rounded-xl bg-white px-5 text-sm shadow-sm">
            {connections.map((connection) => (
              <li key={connection.id} className="flex flex-wrap items-center justify-between gap-3 py-3">
                <span>
                  <ConnectionLink entryId={connection.entryId} className="font-semibold text-club-navy">{sourceTypeLabel(connection.type)} · {connection.entryName}</ConnectionLink>
                  <span className={connection.isScheduled ? "ml-2 text-xs font-semibold text-club-red" : "ml-2 text-xs text-slate-400"}>{connection.isScheduled ? "automātiski" : "tikai ar roku"}</span>
                  <span className="block text-xs text-slate-500">{connection.championshipName}</span>
                  <ConnectionResult connection={connection} ofLatestRun={connection.lastRun !== null && latestRowIds.has(connection.lastRun.id)} />
                </span>
                <span className="flex flex-wrap items-center gap-3">
                  {unfinished.includes(connection.id) && (
                    <TextLink href={`/admin/ielade/pieslegt/${connection.id}`} className="text-sm font-semibold text-club-red">Turpināt pieslēgšanu</TextLink>
                  )}
                  {connection.type === "lff" && <GoalsCompareButton sourceId={connection.id} name={connection.entryName} />}
                  <AdminLink href={`/admin/ielade/parbaude/avots/${connection.id}`} className="rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm font-semibold text-club-navy transition hover:border-club-red">Pārbaudīt tagad</AdminLink>
                </span>
              </li>
            ))}
            {connections.length === 0 && <li className="py-6 text-center text-slate-400">Pieslēgumu nav. Tos pievieno pieteikuma cilnē «Avoti».</li>}
          </ul>
        </section>
    ),
    ielade: <Changes key="ielade" detail={detail} />,
    statistika: (
      <section key="statistika" aria-label="Statistika" className="mb-8">
        <details>
          <summary className="mb-3 text-lg font-extrabold text-club-navy"><h2 className="inline">Statistika</h2></summary>
          <SyncStatsPanel stats={stats} />
        </details>
      </section>
    ),
  };

  return (
    <div className="max-w-5xl">
      {header}
      {waitingBlock(detail)}
      {checkSections(open.questions).map((name) => sections[name])}
    </div>
  );
}
