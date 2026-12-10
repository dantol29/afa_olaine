import { AdminLink } from "@/components/admin/admin-link";
import { RunButton } from "@/components/admin/sync/run-button";
import { db } from "@/db/client";
import { loadConnectionNames } from "@/lib/admin-journal";
import { RECENT_RUN_COUNT } from "@/lib/admin-sync-data";
import { readRunHistory } from "@/lib/sync/run/history";
import { countsText, formatDuration, formatRunTime, mailLabel, seriesText, statusLabel } from "@/lib/admin-sync/run-format";

import { startFullRun } from "../actions";
import { IeladeTabs } from "../ielade-tabs";

// Ielāde → Vēsture: the runs, newest first, each with the rows of its connections. Identical errors in a row are
// one line. «Palaist ielādi tagad» is the same run the schedule starts; the answer comes at once, the result here.

export default async function HistoryPage() {
  const [items, names] = await Promise.all([readRunHistory(db, RECENT_RUN_COUNT), loadConnectionNames()]);
  return (
    <div className="max-w-5xl">
      <h1 className="mb-1 text-2xl font-extrabold text-club-navy">Ielāde</h1>
      <IeladeTabs active="vesture" />
      <div className="mb-4 flex flex-wrap items-center gap-3">
        <RunButton label="Palaist ielādi tagad" action={startFullRun} />
        <span className="text-xs text-slate-400">Tā pati ielāde, ko sāk grafiks: visi ieslēgtie pieslēgumi. Ja ielāde jau notiek, tiks paziņots.</span>
      </div>
      <ul className="flex flex-col gap-3">
        {items.map((item) => item.kind === "errorSeries" ? (
          <li key={`series-${item.rows[0].id}`} className="rounded-xl bg-white p-4 text-sm shadow-sm">
            <span className="font-semibold text-club-red">Kļūda</span> {seriesText(item)}: {item.errorText}
          </li>
        ) : (
          <li key={item.row.id} className="rounded-xl bg-white p-4 text-sm shadow-sm">
            <div className="flex flex-wrap items-baseline justify-between gap-2">
              <span className="font-semibold text-club-navy">{formatRunTime(item.row.startedAt)} — {statusLabel(item.row.status)}</span>
              <AdminLink href={`/admin/ielade/parbaude?run=${item.row.id}`} className="text-xs font-semibold text-club-red hover:underline">Izmaiņas</AdminLink>
            </div>
            <p className="mt-1 text-xs text-slate-500">{countsText(item.row)} · ilgums {formatDuration(item.row.startedAt, item.row.finishedAt)} · vēstule: {mailLabel(item.row.emailStatus)}</p>
            {item.row.errorText && <p className="mt-1 text-xs text-club-red">{item.row.errorText}</p>}
            {item.row.emailError && <p className="mt-1 text-xs text-club-red">Vēstule: {item.row.emailError}</p>}
            <ul className="mt-2 divide-y divide-slate-100 text-xs text-slate-600">
              {item.row.sources.map((row) => (
                <li key={row.id} className="py-1.5">
                  <span className="font-semibold text-club-navy">{names.get(row.sourceId as number) ?? `avots ${row.sourceId}`}</span> — {statusLabel(row.status)}; {countsText(row)}
                  {row.errorText && <span className="text-club-red">; {row.errorText}</span>}
                </li>
              ))}
            </ul>
          </li>
        ))}
        {items.length === 0 && <li className="rounded-xl bg-white p-8 text-center text-sm text-slate-400 shadow-sm">Ielādes vēl nav bijušas.</li>}
      </ul>
    </div>
  );
}
