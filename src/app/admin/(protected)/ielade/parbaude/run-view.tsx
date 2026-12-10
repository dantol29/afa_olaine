import { ConnectionLink } from "@/components/admin/connection-link";
import { TextLink } from "@/components/admin/text-link";
import { RunRefresh } from "@/components/admin/sync/run-refresh";
import { HelpTip } from "@/components/admin/help-tip";
import type { ConnectionRow, RunDetail } from "@/lib/admin-sync-data";
import { countsText, formatDuration, formatRunTime, mailLabel, statusLabel } from "@/lib/admin-sync/run-format";
import { PROGRESS_LABELS, runProgress } from "@/lib/admin-sync/run-progress";
import { sourceTypeLabel } from "@/lib/source-types";

import { Changes, Questions } from "./run-sections";

// The page of one run. While it goes on: where each connection stands, reloading by itself. Then its result, the
// questions of its connections and its changes. `planned`: the connections it was started for.

export function RunView({ detail, planned, connections }: { detail: RunDetail; planned: readonly number[]; connections: readonly ConnectionRow[] }) {
  const { run, going } = detail;
  const nameOf = (sourceId: number) => {
    const connection = connections.find((candidate) => candidate.id === sourceId);
    return connection ? `${sourceTypeLabel(connection.type)} · ${connection.entryName}` : `avots ${sourceId}`;
  };
  const progress = runProgress(planned, detail.sourceRows, going);
  const interrupted = run.status === "running" && !going;

  return (
    <>
      {going && <RunRefresh />}
      <section aria-label="Ielādes gaita" className="mb-8">
        <h2 className="mb-3 text-lg font-extrabold text-club-navy">Ielāde {formatRunTime(run.startedAt)} <HelpTip topic="run.progress" label="Ielādes gaita" /></h2>
        <div className="rounded-xl bg-white p-5 text-sm shadow-sm">
          <p role="status" className="font-semibold text-club-navy">
            {going ? "Notiek ielāde… lapa atjaunojas pati."
              : interrupted ? "Ielāde pārtraukta: nepabeidza stundas laikā."
                : `Pabeigta — ${statusLabel(run, { sourceCount: detail.sourceRows.length })}; ${countsText(run)} · ilgums ${formatDuration(run.startedAt, run.finishedAt)} · vēstule: ${mailLabel(run.emailStatus)}`}
          </p>
          {run.errorText && <p className="mt-1 text-club-red">{run.errorText}</p>}
          <ul className="mt-3 divide-y divide-slate-100">
            {progress.map(({ sourceId, state, row }) => (
              <li key={sourceId} className="py-2 text-slate-600">
                <ConnectionLink entryId={connections.find((connection) => connection.id === sourceId)?.entryId} className="font-semibold text-club-navy">{nameOf(sourceId)}</ConnectionLink>
                {" "}— <span className={state === "error" ? "font-semibold text-club-red" : "font-semibold text-club-navy"}>{PROGRESS_LABELS[state]}</span>
                {row && (state === "done" || state === "partial") && `; ${countsText(row)}`}
                {row?.errorText && <span className="text-club-red">; {row.errorText}</span>}
              </li>
            ))}
            {progress.length === 0 && <li className="py-2 text-slate-400">{going ? "Sagatavo avotus…" : "Šajā ielādē nebija neviena pieslēguma."}</li>}
          </ul>
        </div>
        <p className="mt-2 text-xs"><TextLink href="/admin/ielade/parbaude" className="font-semibold text-club-red">Uz Pārbaudi</TextLink></p>
      </section>
      {!going && (
        <>
          <Questions ofRun={detail} />
          <Changes detail={detail} />
        </>
      )}
    </>
  );
}
