import { Suspense } from "react";

import { AdminLink } from "@/components/admin/admin-link";
import { ProposalsBoard } from "@/components/admin/sync/proposals-board";
import { RunButton } from "@/components/admin/sync/run-button";
import { SyncStatsPanel } from "@/components/admin/sync/stats-panel";
import { ACTION_LABELS, ACTOR_LABELS, changeLines, formatJournalTime, tableLabel } from "@/lib/admin-journal-format";
import {
  CHANGES_LIMIT, countOpenProposals, loadConnectionRows, loadGoalsComparison, loadQuestionBoard, loadRunDetail, loadSyncStats,
} from "@/lib/admin-sync-data";
import { countsText, formatDuration, formatRunTime, mailLabel, rigaIsoDate, statusLabel } from "@/lib/admin-sync/run-format";
import { sourceTypeLabel } from "@/lib/source-types";

import { startFullRun, startSourceCheck } from "../actions";
import { IeladeTabs } from "../ielade-tabs";

// Ielāde → Pārbaude: what the last run (or the run chosen with ?run=) read and did, the questions it left open, its
// changes, and — on request, because it reads the source page — the goals of LFF set against our protocols.

type SearchParams = Record<string, string | string[] | undefined>;
const first = (value: string | string[] | undefined) => (Array.isArray(value) ? value[0] : value);
const asId = (value: string | undefined): number | null => (value !== undefined && /^\d+$/.test(value) ? Number(value) : null);

const COMPARISON_STATUS: Record<string, string> = { same: "sakrīt", differs: "atšķiras", sourceOnly: "tikai avotā", oursOnly: "tikai pie mums" };

async function Comparison({ sourceId }: { sourceId: number }) {
  const result = await loadGoalsComparison(sourceId);
  return (
    <section aria-label="Salīdzinājums ar LFF" className="mb-8">
      <h2 className="mb-3 text-lg font-extrabold text-club-navy">Salīdzinājums ar LFF</h2>
      {"error" in result ? <p className="rounded-xl bg-white p-4 text-sm text-club-red shadow-sm">{result.error}</p> : (
        <table className="w-full max-w-2xl overflow-hidden rounded-xl bg-white text-left text-sm shadow-sm">
          <thead>
            <tr className="border-b border-slate-200 text-slate-400">
              <th className="p-3 font-semibold">Spēlētājs</th><th className="p-3 font-semibold">LFF vārti</th>
              <th className="p-3 font-semibold">Mūsu protokolos</th><th className="p-3 font-semibold">Stāvoklis</th>
            </tr>
          </thead>
          <tbody>
            {result.rows.map((row) => (
              <tr key={`${row.name}-${row.status}`} className={row.status === "same" ? "border-b border-slate-100" : "border-b border-slate-100 bg-club-red/5"}>
                <td className="p-3 text-club-navy">{row.name}</td><td className="p-3">{row.source ?? "—"}</td><td className="p-3">{row.ours ?? "—"}</td>
                <td className="p-3 text-slate-500">{COMPARISON_STATUS[row.status]}</td>
              </tr>
            ))}
            {result.rows.length === 0 && <tr><td colSpan={4} className="p-6 text-center text-slate-400">Vārtu nav ne avotā, ne protokolos.</td></tr>}
          </tbody>
        </table>
      )}
    </section>
  );
}

export default async function ParbaudePage({ searchParams }: { searchParams: Promise<SearchParams> }) {
  const params = await searchParams;
  const runId = asId(first(params.run));
  const compareId = asId(first(params.salidzinat));
  const [detail, connections, counts, stats] = await Promise.all([loadRunDetail(runId), loadConnectionRows(), countOpenProposals(), loadSyncStats()]);
  if (runId !== null && !detail) {
    return (
      <div className="max-w-5xl">
        <h1 className="mb-1 text-2xl font-extrabold text-club-navy">Ielāde</h1>
        <IeladeTabs active="parbaude" />
        <p role="alert" className="rounded-xl bg-white p-8 text-center text-sm font-semibold text-club-red shadow-sm">
          Ielāde nav atrasta. <AdminLink href="/admin/ielade/vesture" className="text-club-red underline">Uz vēsturi</AdminLink>
        </p>
      </div>
    );
  }
  const { cards, options } = await loadQuestionBoard(detail && runId !== null ? detail.sourceIds : undefined);

  return (
    <div className="max-w-5xl">
      <h1 className="mb-1 text-2xl font-extrabold text-club-navy">Ielāde</h1>
      <IeladeTabs active="parbaude" />

      <section aria-label="Pieslēgumi" className="mb-8">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
          <h2 className="text-lg font-extrabold text-club-navy">Pieslēgumi</h2>
          <RunButton label="Palaist ielādi tagad" action={startFullRun} />
        </div>
        <ul className="divide-y divide-slate-100 rounded-xl bg-white px-5 text-sm shadow-sm">
          {connections.map((connection) => (
            <li key={connection.id} className="flex flex-wrap items-center justify-between gap-3 py-3">
              <span>
                <span className="font-semibold text-club-navy">{sourceTypeLabel(connection.type)} · {connection.entryName}</span>
                <span className={connection.isEnabled ? "ml-2 text-xs font-semibold text-club-red" : "ml-2 text-xs text-slate-400"}>{connection.isEnabled ? "ieslēgts" : "izslēgts"}</span>
                <span className="block text-xs text-slate-500">
                  {connection.championshipName} · {connection.lastRun ? `${formatRunTime(connection.lastRun.startedAt)} — ${statusLabel(connection.lastRun.status)}; ${countsText(connection.lastRun)}${connection.lastRun.errorText ? `; ${connection.lastRun.errorText}` : ""}` : "vēl nav bijusi ielāde"}
                  {connection.openQuestions > 0 && ` · atvērti jautājumi: ${connection.openQuestions}`}
                </span>
              </span>
              <span className="flex flex-wrap items-center gap-3">
                <AdminLink href={`/admin/cempionati/pieteikums/${connection.entryId}?tab=avoti`} className="text-xs font-semibold text-club-red hover:underline">Labot</AdminLink>
                {connection.type === "lff" && <AdminLink href={`/admin/ielade/parbaude?salidzinat=${connection.id}`} className="text-xs font-semibold text-club-red hover:underline">Salīdzināt ar LFF</AdminLink>}
                <RunButton label="Pārbaudīt tagad" quiet action={startSourceCheck.bind(null, connection.id)} />
              </span>
            </li>
          ))}
          {connections.length === 0 && <li className="py-6 text-center text-slate-400">Pieslēgumu nav. Tos pievieno pieteikuma cilnē «Avoti».</li>}
        </ul>
      </section>

      <section aria-label="Statistika" className="mb-8">
        <h2 className="mb-3 text-lg font-extrabold text-club-navy">Statistika</h2>
        <SyncStatsPanel stats={stats} />
      </section>

      {compareId !== null && (
        <Suspense fallback={<p className="mb-8 text-sm text-slate-500">Lasa LFF lapu…</p>}>
          <Comparison sourceId={compareId} />
        </Suspense>
      )}

      <section aria-label="Pēdējā ielāde" className="mb-8">
        <h2 className="mb-3 text-lg font-extrabold text-club-navy">{runId === null ? "Pēdējā ielāde" : "Izvēlētā ielāde"}</h2>
        {detail ? (
          <div className="rounded-xl bg-white p-5 text-sm shadow-sm">
            <p className="text-club-navy">
              <span className="font-semibold">{formatRunTime(detail.run.startedAt)}</span> — {statusLabel(detail.run.status)}; {countsText(detail.run)}
              {" "}· ilgums {formatDuration(detail.run.startedAt, detail.run.finishedAt)} · vēstule: {mailLabel(detail.run.emailStatus)}
            </p>
            {detail.run.errorText && <p className="mt-1 text-club-red">{detail.run.errorText}</p>}
            <ul className="mt-3 divide-y divide-slate-100">
              {detail.sourceRows.map((row) => (
                <li key={row.id} className="py-2 text-slate-600">
                  <span className="font-semibold text-club-navy">{connections.find((connection) => connection.id === row.sourceId)?.entryName ?? `avots ${row.sourceId}`}</span>
                  {" "}— {statusLabel(row.status)}; {countsText(row)}{row.errorText && <span className="text-club-red">; {row.errorText}</span>}
                </li>
              ))}
              {detail.sourceRows.length === 0 && <li className="py-2 text-slate-400">Šajā ielādē nebija neviena ieslēgta pieslēguma.</li>}
            </ul>
          </div>
        ) : <p className="rounded-xl bg-white p-6 text-center text-sm text-slate-400 shadow-sm">Ielādes vēl nav bijušas.</p>}
      </section>

      <section aria-label="Jautājumi" className="mb-8">
        <h2 className="mb-3 text-lg font-extrabold text-club-navy">Jautājumi</h2>
        {runId !== null && <p className="mb-3 text-xs text-slate-500">Rādīti šīs ielādes pieslēgumu atvērtie jautājumi. <AdminLink href="/admin/ielade/parbaude" className="font-semibold text-club-red hover:underline">Rādīt visus</AdminLink></p>}
        <ProposalsBoard cards={cards} options={options} batch empty="Atvērtu jautājumu nav." />
      </section>

      <section aria-label="Izmaiņas" className="mb-8">
        <h2 className="mb-3 text-lg font-extrabold text-club-navy">Izmaiņas</h2>
        {counts.suggestions > 0 && (
          <p className="mb-3 text-sm text-slate-600">
            Tikai ieteikums, nekas nav mainīts: {counts.suggestions}.{" "}
            <AdminLink href="/admin/ielade/ieteikumi" className="font-semibold text-club-red hover:underline">Atvērt ieteikumus</AdminLink>
          </p>
        )}
        {detail && detail.changes.length > 0 ? (
          <table className="w-full overflow-hidden rounded-xl bg-white text-left text-sm shadow-sm">
            <thead>
              <tr className="border-b border-slate-200 text-slate-400">
                <th className="p-3 font-semibold">Kad</th><th className="p-3 font-semibold">Ko</th><th className="p-3 font-semibold">Bija → kļuva</th>
              </tr>
            </thead>
            <tbody>
              {detail.changes.map((row) => (
                <tr key={row.id} className="border-b border-slate-100 align-top last:border-0">
                  <td className="whitespace-nowrap p-3 text-slate-500">{formatJournalTime(row.createdAt)}<span className="block text-xs">{ACTOR_LABELS[row.actor]} · {row.connection}</span></td>
                  <td className="p-3 font-semibold text-club-navy">{tableLabel(row.table)} <span className="font-normal text-slate-500">№ {row.recordKey}</span><span className="block text-xs font-normal text-slate-500">{ACTION_LABELS[row.action]}</span></td>
                  <td className="p-3 text-xs text-slate-500">{changeLines(row).map((line) => <span key={line} className="block break-all">{line}</span>)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        ) : <p className="rounded-xl bg-white p-6 text-center text-sm text-slate-400 shadow-sm">Šajā ielādē izmaiņu nebija.</p>}
        {detail?.hasMoreChanges && <p className="mt-2 text-xs text-slate-400">Rādītas pirmās {CHANGES_LIMIT} izmaiņas. Pārējās skatiet <AdminLink href={`/admin/zurnals?kas=sync&no=${rigaIsoDate(detail.run.startedAt)}&lidz=${rigaIsoDate(detail.run.finishedAt ?? detail.run.startedAt)}`} className="font-semibold text-club-red hover:underline">žurnālā</AdminLink>.</p>}
        <p className="mt-2 text-xs text-slate-400">Atbildes, ko devāt jautājumiem, žurnālā ir ierakstītas kā pieslēguma darbs, bet ārpus ielādes laika: tās redzamas žurnālā pie attiecīgās spēles.</p>
      </section>
    </div>
  );
}
