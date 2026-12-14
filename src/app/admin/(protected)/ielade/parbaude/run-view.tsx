import { ConnectionLink } from "@/components/admin/connection-link";
import { TextLink } from "@/components/admin/text-link";
import { RunRefresh } from "@/components/admin/sync/run-refresh";
import { HelpTip } from "@/components/admin/help-tip";
import { Busy, Spinner } from "@/components/admin/spinner";
import type { ConnectionRow, RunDetail } from "@/lib/admin-sync-data";
import { describeSourceRun, formatDuration, formatRunTime, mailLabel, mergeChanges, NO_CHANGES_TEXT, type SourceRunOutcome, statusLabel } from "@/lib/admin-sync/run-format";
import { type RunStage, runProgress, runStage, unknownProgressText } from "@/lib/admin-sync/run-progress";
import { sourceTypeLabel } from "@/lib/source-types";

import { Changes, Questions } from "./run-sections";

// The page of one run. While it goes on: where each connection stands, reloading by itself. Then its result, the
// questions of its connections and its changes. `planned`: the connections it was started for.

export function RunView({ detail, planned, connections, progressOnly = false }: {
  detail: RunDetail; planned: readonly number[]; connections: readonly ConnectionRow[];
  /** Only where the load stands (the connect steps show their own questions). */
  progressOnly?: boolean;
}) {
  const { run, going } = detail;
  const nameOf = (sourceId: number) => {
    const connection = connections.find((candidate) => candidate.id === sourceId);
    return connection ? `${sourceTypeLabel(connection.type)} · ${connection.entryName}` : `avots ${sourceId}`;
  };
  const progress = runProgress(planned, detail.sourceRows, going, detail.live);
  const stage = detail.live ? runStage(detail.live, nameOf) : null;
  const interrupted = run.status === "running" && !going;
  // The run's own text is shown apart, so only what it wrote and asked is said after its state.
  const total = written(describeSourceRun({ ...run, errorText: null }, mergeChanges(Object.values(detail.rowChanges))));

  const rowWritten = (row: RunDetail["sourceRows"][number]) => {
    const text = written(describeSourceRun(row, detail.rowChanges[row.id]));
    return text && `; ${text}`;
  };

  return (
    <>
      {going && <RunRefresh />}
      <section aria-label="Ielādes gaita" className="mb-8">
        <h2 className="mb-3 text-lg font-extrabold text-club-navy">Ielāde <span className="whitespace-nowrap">{formatRunTime(run.startedAt)} <HelpTip topic="run.progress" label="Ielādes gaita" /></span></h2>
        <div className="rounded-xl bg-white p-5 text-sm shadow-sm">
          <p role="status" className="font-semibold text-club-navy">
            {going ? (stage ? <><Spinner className="mr-1.5 text-amber-500" />Notiek ielāde… lapa atjaunojas pati.</> : unknownProgressText(run.startedAt))
              : interrupted ? "Ielāde pārtraukta: nepabeidza stundas laikā."
                : `Pabeigta — ${statusLabel(run, { sourceCount: detail.sourceRows.length })}${total && `; ${total}`} · ilgums ${formatDuration(run.startedAt, run.finishedAt)} · vēstule: ${mailLabel(run.emailStatus)}`}
          </p>
          {stage && <Stage stage={stage} />}
          {run.errorText && <p className="mt-1 text-club-red">{run.errorText}</p>}
          <ul className="mt-3 divide-y divide-slate-100">
            {progress.map(({ sourceId, state, row, label }) => (
              <li key={sourceId} className="py-2 text-slate-600">
                <ConnectionLink entryId={connections.find((connection) => connection.id === sourceId)?.entryId} className="font-semibold text-club-navy">{nameOf(sourceId)}</ConnectionLink>
                {" "}— <span className={state === "error" ? "font-semibold text-club-red" : "font-semibold text-club-navy"}>
                  {(state === "list" || state === "protocols") && <Spinner className="mr-1.5 text-amber-500" />}{label}
                </span>
                {row && (state === "done" || state === "partial") && rowWritten(row)}
                {row?.errorText && <span className="text-club-red">; {row.errorText}</span>}
              </li>
            ))}
            {progress.length === 0 && <li className="py-2 text-slate-400">{going ? <Busy>Sagatavo avotus…</Busy> : "Šajā ielādē nebija neviena pieslēguma."}</li>}
          </ul>
        </div>
        {!progressOnly && <p className="mt-2 text-xs"><TextLink href="/admin/ielade/parbaude" className="font-semibold text-club-red">Uz Pārbaudi</TextLink></p>}
      </section>
      {!going && !progressOnly && (
        <>
          <Questions ofRun={detail} />
          <Changes detail={detail} />
        </>
      )}
    </>
  );
}

/** «pievienotas 2 spēles; jauni jautājumi un ieteikumi: 1», «bez izmaiņām», or nothing for a failure that wrote nothing. */
function written({ changes, asked, quiet }: SourceRunOutcome): string {
  return quiet ? NO_CHANGES_TEXT : [changes, asked].filter(Boolean).join("; ");
}

function Stage({ stage }: { stage: RunStage }) {
  return (
    <div className="mt-2 text-slate-600">
      <p className="font-semibold">{stage.step}</p>
      {stage.percent !== null && (
        <div role="progressbar" aria-label="Nolasītie protokoli" aria-valuemin={0} aria-valuemax={100} aria-valuenow={stage.percent} className="my-1 h-2 max-w-md overflow-hidden rounded-full bg-slate-100">
          <div className="h-full bg-amber-400" style={{ width: `${stage.percent}%` }} />
        </div>
      )}
      {stage.current && <p>{stage.current}</p>}
      {stage.remaining && <p>{stage.remaining}</p>}
    </div>
  );
}
