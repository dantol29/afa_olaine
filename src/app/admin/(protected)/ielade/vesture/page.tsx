import { ConnectionLink } from "@/components/admin/connection-link";
import { TextLink } from "@/components/admin/text-link";
import { RunAllButton } from "@/components/admin/sync/run-all-button";
import { HelpTip } from "@/components/admin/help-tip";
import { db } from "@/db/client";
import { loadConnectionEntries, loadConnectionNames } from "@/lib/admin-journal";
import { requireAdmin } from "@/lib/admin-session";
import { loadScheduledSources, RECENT_RUN_COUNT } from "@/lib/admin-sync-data";
import { readRunHistory } from "@/lib/sync/run/history";
import { countsText, formatDuration, formatRunTime, mailLabel, seriesText, statusLabel } from "@/lib/admin-sync/run-format";

import { IeladeTabs } from "../ielade-tabs";

// Ielāde → Vēsture: the runs, newest first, each with the rows of its connections. Identical errors in a row are
// one line. «Palaist ielādi tagad» is the same run the schedule starts; its own page follows it.

export default async function HistoryPage() {
  await requireAdmin();
  const [items, names, entryIds, scheduled] = await Promise.all([
    readRunHistory(db, RECENT_RUN_COUNT), loadConnectionNames(), loadConnectionEntries(), loadScheduledSources(),
  ]);
  return (
    <div className="max-w-5xl">
      <h1 className="mb-1 text-2xl font-extrabold text-club-navy">Ielāde</h1>
      <IeladeTabs active="vesture" />
      <div className="mb-4 flex flex-wrap items-center gap-3">
        <RunAllButton sources={scheduled} />
        <span className="text-xs text-slate-400">Tā pati ielāde, ko sāk grafiks: visi avoti ar «Ielādēt automātiski». Ja ielāde jau notiek, tiks paziņots.</span>
      </div>
      <p className="mb-2 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-slate-500">
        <span className="inline-flex items-center gap-1">Vēsture <HelpTip topic="history.list" label="Vēsture" /></span>
        <span className="inline-flex items-center gap-1">Ielādes rezultāts <HelpTip topic="ielade.runResult" label="Ielādes rezultāts" /></span>
        <span className="inline-flex items-center gap-1">Vēstule <HelpTip topic="run.mail" label="Vēstule" /></span>
      </p>
      <ul className="flex flex-col gap-3">
        {items.map((item) => item.kind === "errorSeries" ? (
          <li key={`series-${item.rows[0].id}`} className="rounded-xl bg-white p-4 text-sm shadow-sm">
            <span className="font-semibold text-club-red">Kļūda</span> {seriesText(item)}: {item.errorText}
          </li>
        ) : (
          <li key={item.row.id} className="rounded-xl bg-white p-4 text-sm shadow-sm">
            <div className="flex flex-wrap items-baseline justify-between gap-2">
              <span className="font-semibold text-club-navy">{formatRunTime(item.row.startedAt)} — {statusLabel(item.row, { sourceCount: item.row.sources.length })}</span>
              <TextLink href={`/admin/ielade/parbaude?run=${item.row.id}`} className="text-xs font-semibold text-club-red">Izmaiņas</TextLink>
            </div>
            <p className="mt-1 text-xs text-slate-500">{countsText(item.row)} · ilgums {formatDuration(item.row.startedAt, item.row.finishedAt)} · vēstule: {mailLabel(item.row.emailStatus)}</p>
            {item.row.errorText && <p className="mt-1 text-xs text-club-red">{item.row.errorText}</p>}
            {item.row.emailError && <p className="mt-1 text-xs text-club-red">Vēstule: {item.row.emailError}</p>}
            <ul className="mt-2 divide-y divide-slate-100 text-xs text-slate-600">
              {item.row.sources.map((row) => (
                <li key={row.id} className="py-1.5">
                  <ConnectionLink entryId={entryIds.get(row.sourceId as number)} className="font-semibold text-club-navy">{names.get(row.sourceId as number) ?? `avots ${row.sourceId}`}</ConnectionLink> — {statusLabel({ status: row.status, startedAt: item.row.startedAt })}; {countsText(row)}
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
