import { ConnectionLink } from "@/components/admin/connection-link";
import { TextLink } from "@/components/admin/text-link";
import { RunAllButton } from "@/components/admin/sync/run-all-button";
import { HelpTip } from "@/components/admin/help-tip";
import { RunAlert } from "@/components/admin/sync/run-alert";
import { NoLoadsLine, QuietRuns } from "@/components/admin/sync/run-groups";
import { db } from "@/db/client";
import { loadConnectionEntries, loadShortConnectionNames } from "@/lib/admin-journal";
import { loadRunChanges } from "@/lib/admin-run-changes";
import { requireAdmin } from "@/lib/admin-session";
import { loadScheduledSources } from "@/lib/admin-sync-data";
import { type HistoryRun, readRunTimeline } from "@/lib/sync/run/history";
import { describeRunEntry, formatRunRange, formatRunShort, loadingsText, NO_CHANGES_TEXT, NO_LOADS_TEXT, type RunChanges, runErrorText, RUNNING_LABEL, seriesText } from "@/lib/admin-sync/run-format";

import { IeladeTabs } from "../ielade-tabs";

// Ielāde → Vēsture: the runs of the last days, newest first, each with the rows of its connections. Identical errors
// in a row are one line, and so are runs with nothing to report; a time without loads is said. «Palaist ielādi tagad» is the same run the schedule starts; its own page follows it.

const DAYS_STEP = 7;
const MAX_DAYS = DAYS_STEP * 520;
const MS_PER_DAY = 24 * 60 * 60 * 1000;

export default async function HistoryPage({ searchParams }: { searchParams: Promise<{ dienas?: string | string[] }> }) {
  await requireAdmin();
  const asked = Number((await searchParams).dienas);
  const days = Number.isInteger(asked) && asked > DAYS_STEP ? Math.min(asked, MAX_DAYS) : DAYS_STEP;
  // The page is rendered per request, and «the last days» are counted from that moment.
  // eslint-disable-next-line react-hooks/purity
  const now = Date.now();
  const changes: Record<number, RunChanges> = {};
  const [{ items, olderAt }, names, entryIds, scheduled] = await Promise.all([
    readRunTimeline(db, {
      now, since: now - days * MS_PER_DAY,
      readQuiet: async (runs) => {
        Object.assign(changes, await loadRunChanges(runs.flatMap((run) => run.sources), now));
        return new Set(runs.filter((run) => describeRunEntry(run.run, run.sources, changes, now).quiet).map((run) => run.id));
      },
    }),
    loadShortConnectionNames(), loadConnectionEntries(), loadScheduledSources(),
  ]);
  const shared = { names, entryIds, changes, now };
  // Enough more days to show at least one more run, however long the pause before it.
  const olderDays = olderAt === null ? null : Math.max(days + DAYS_STEP, Math.ceil((now - olderAt) / MS_PER_DAY / DAYS_STEP) * DAYS_STEP);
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
        {items.map((item) => {
          if (item.kind === "errorSeries") return (
            <li key={`series-${item.rows[0].id}`} className="rounded-xl bg-white p-4 text-sm shadow-sm">
              <RunAlert>neizdevās {seriesText(item)}: {runErrorText(item.errorText)}</RunAlert>
            </li>
          );
          if (item.kind === "gap") return <NoLoadsLine key={`gap-${item.to}`}>{formatRunRange(item.from, item.to)} · {NO_LOADS_TEXT}</NoLoadsLine>;
          if (item.kind === "quiet") return (
            <QuietRuns key={`quiet-${item.rows[0].id}`} summary={`${formatRunRange(item.rows[item.rows.length - 1].startedAt, item.rows[0].startedAt)} · ${NO_CHANGES_TEXT}, ${loadingsText(item.rows.length)}`}>
              {item.rows.map((row) => <RunEntry key={row.id} run={row} className="py-2" {...shared} />)}
            </QuietRuns>
          );
          return <RunEntry key={item.row.id} run={item.row} className="rounded-xl bg-white p-4 text-sm shadow-sm" {...shared} />;
        })}
        {items.length === 0 && <li className="rounded-xl bg-white p-8 text-center text-sm text-slate-400 shadow-sm">Ielādes vēl nav bijušas.</li>}
      </ul>
      {olderDays !== null && (
        <p className="mt-4 text-sm">
          <TextLink href={`/admin/ielade/vesture?dienas=${olderDays}`} scroll={false} className="font-semibold text-club-red">Rādīt vecākas</TextLink>
        </p>
      )}
    </div>
  );
}

/** One run: a single line when nothing happened; otherwise only the connections and troubles worth a look. */
function RunEntry({ run, names, entryIds, changes, now, className }: {
  run: HistoryRun; names: ReadonlyMap<number, string>; entryIds: ReadonlyMap<number, number>; changes: Record<number, RunChanges>; now: number; className: string;
}) {
  const { own, notable, trouble, quiet } = describeRunEntry(run.run, run.sources, changes, now);
  return (
    <li className={className}>
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <span className="font-semibold text-club-navy">
          {formatRunShort(run.run.startedAt)}{quiet ? ` — ${NO_CHANGES_TEXT}` : own.state ? ` — ${own.state}` : ""}
        </span>
        <TextLink href={`/admin/ielade/parbaude?run=${run.run.id}`} className="text-xs font-semibold text-club-red">Izmaiņas</TextLink>
      </div>
      {trouble && <RunAlert>{trouble}</RunAlert>}
      {notable.length > 0 && (
        <ul className="mt-1 text-slate-600">
          {notable.map(({ row, outcome }) => {
            const said = [outcome.changes, outcome.asked].filter(Boolean).join("; ");
            const going = !said && !outcome.trouble && !outcome.warning;
            return (
              <li key={row.id} className="py-1">
                <ConnectionLink entryId={entryIds.get(row.sourceId as number)} className="font-semibold text-club-navy">{names.get(row.sourceId as number) ?? `avots ${row.sourceId}`}</ConnectionLink>
                {(said || going) && ` — ${said || RUNNING_LABEL}`}
                {outcome.trouble && <RunAlert>{outcome.trouble}</RunAlert>}
                {outcome.warning && <RunAlert>{outcome.warning}</RunAlert>}
              </li>
            );
          })}
        </ul>
      )}
      {own.letter && <RunAlert>{own.letter}</RunAlert>}
    </li>
  );
}
