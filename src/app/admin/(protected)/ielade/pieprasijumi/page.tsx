import { ConnectionLink } from "@/components/admin/connection-link";
import { TableScroll } from "@/components/admin/table-scroll";
import { TextLink } from "@/components/admin/text-link";
import { HelpTip } from "@/components/admin/help-tip";
import { loadConnectionEntries, loadConnectionNames } from "@/lib/admin-journal";
import { requireAdmin } from "@/lib/admin-session";
import { loadRequestStats } from "@/lib/admin-sync-requests";
import {
  answerText, CONNECTION_PARAM, formatBytes, formatCount, formatSeconds, isFailed, LATEST_REQUESTS_LIMIT, parseRequestFilters,
  PERIOD_PARAM, purposeLabel, REQUEST_PERIODS, requestsText, shortDay, SLOWEST_PAGES_LIMIT,
} from "@/lib/admin-sync/requests";
import { formatRunShort, formatRunTime } from "@/lib/admin-sync/run-format";
import { cn } from "@/lib/utils";

import { IeladeTabs } from "../ielade-tabs";

// Ielāde → Pieprasījumi: how the sync's requests to LFF and Viola went in a period — totals, requests per day, per
// connection, the slowest pages and the latest requests. The filters are plain form fields sent by "Rādīt" (GET).
// Addresses refused before sending (outside the source) are not requests: only their own small figure.

type SearchParams = Record<string, string | string[] | undefined>;

const FIELD_CLASS = "mt-1.5 block rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm text-club-navy outline-none focus:border-club-red";
const TABLE_CLASS = "w-full overflow-hidden rounded-xl bg-white text-left text-sm shadow-sm";
const HEAD_ROW_CLASS = "border-b border-slate-200 text-slate-400";
const ROW_CLASS = "border-b border-slate-100 last:border-0";

function Metric({ label, value, alert = false }: { label: string; value: string; alert?: boolean }) {
  return (
    <div className="rounded-xl bg-white p-4 shadow-sm">
      <p className="text-xs text-slate-400">{label}</p>
      <p className={cn("mt-1 text-2xl font-extrabold", alert ? "text-club-red" : "text-club-navy")}>{value}</p>
    </div>
  );
}

export default async function RequestsPage({ searchParams }: { searchParams: Promise<SearchParams> }) {
  await requireAdmin();
  const params = await searchParams;
  const [names, entryIds] = await Promise.all([loadConnectionNames(), loadConnectionEntries()]);
  const filters = parseRequestFilters(params, [...names.keys()]);
  const stats = await loadRequestStats(filters);
  const nameOf = (sourceId: number | null) => (sourceId === null ? "bez pieslēguma" : names.get(sourceId) ?? `avots ${sourceId}`);
  const empty = stats.totals.requests === 0 && stats.totals.refused === 0;
  const dayTotal = stats.days.reduce((sum, bar) => sum + bar.count, 0);

  return (
    <div className="max-w-5xl">
      <h1 className="mb-1 text-2xl font-extrabold text-club-navy">Ielāde</h1>
      <IeladeTabs active="pieprasijumi" />

      <form method="get" className="mb-6 flex flex-wrap items-end gap-3 rounded-xl bg-white p-4 shadow-sm">
        <label className="block text-sm font-semibold text-club-navy">
          <span className="whitespace-nowrap">Periods <HelpTip topic="requests.filters" label="Periods" /></span>
          <select name={PERIOD_PARAM} defaultValue={String(filters.days)} className={FIELD_CLASS}>
            {REQUEST_PERIODS.map((days) => <option key={days} value={days}>{days} dienas</option>)}
          </select>
        </label>
        <label className="block text-sm font-semibold text-club-navy">
          <span className="whitespace-nowrap">Pieslēgums <HelpTip topic="requests.filters" label="Pieslēgums" /></span>
          <select name={CONNECTION_PARAM} defaultValue={filters.sourceId === null ? "" : String(filters.sourceId)} className={FIELD_CLASS}>
            <option value="">Visi</option>
            {[...names].map(([id, name]) => <option key={id} value={id}>{name}</option>)}
          </select>
        </label>
        <button type="submit" className="rounded-lg bg-club-red px-4 py-2 text-sm font-semibold text-white hover:bg-club-red-dark">Rādīt</button>
      </form>

      {empty ? (
        <p className="rounded-xl bg-white p-8 text-center text-sm text-slate-400 shadow-sm">Šajā periodā pieprasījumu nav.</p>
      ) : (
        <>
          <p className="mb-1 flex items-center justify-end gap-1 text-xs text-slate-500">Ko nozīmē skaitļi <HelpTip topic="requests.figures" label="Ko nozīmē skaitļi" /></p>
          <div className="mb-2 grid grid-cols-2 gap-3 md:grid-cols-4">
            <Metric label="Pieprasījumi" value={formatCount(stats.totals.requests)} />
            <Metric label="Ar kļūdu" value={formatCount(stats.totals.failed)} alert={stats.totals.failed > 0} />
            <Metric label="Vidējais laiks" value={formatSeconds(stats.totals.averageMs)} />
            <Metric label="Apjoms" value={formatBytes(stats.totals.bytes)} />
          </div>
          <p className="mb-8 text-xs text-slate-400">
            Atteikti: {formatCount(stats.totals.refused)} (adrese ārpus avota; netika sūtīti, nav ieskaitīti augstāk)
          </p>

          <section aria-labelledby="requests-days" className="mb-8">
            <h2 id="requests-days" className="mb-3 text-lg font-extrabold text-club-navy">Pa dienām</h2>
            <div className="rounded-xl bg-white p-4 shadow-sm">
              <div
                role="img"
                aria-label={`Pieprasījumi pa dienām no ${shortDay(stats.days[0].day)} līdz ${shortDay(stats.days[stats.days.length - 1].day)}: kopā ${requestsText(dayTotal)}`}
                className="flex h-28 items-end gap-1"
              >
                {stats.days.map((bar) => (
                  <div
                    key={bar.day}
                    title={`${shortDay(bar.day)}: ${requestsText(bar.count)}, ar kļūdu ${formatCount(bar.errors)}`}
                    className="flex-1 rounded-sm bg-club-red/80"
                    style={{ height: `${bar.heightPercent}%` }}
                  />
                ))}
              </div>
              <div aria-hidden="true" className="mt-1 flex justify-between text-xs text-slate-400">
                <span>{shortDay(stats.days[0].day)}</span>
                <span>{shortDay(stats.days[stats.days.length - 1].day)}</span>
              </div>
              {/* The same numbers for screen readers: the bars themselves are one image. */}
              <table className="sr-only">
                <caption>Pieprasījumi pa dienām</caption>
                <thead><tr><th scope="col">Diena</th><th scope="col">Pieprasījumi</th><th scope="col">Ar kļūdu</th></tr></thead>
                <tbody>
                  {stats.days.map((bar) => (
                    <tr key={bar.day}><td>{shortDay(bar.day)}</td><td>{formatCount(bar.count)}</td><td>{formatCount(bar.errors)}</td></tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>

          <section aria-labelledby="requests-connections" className="mb-8">
            <h2 id="requests-connections" className="mb-3 text-lg font-extrabold text-club-navy">Pa pieslēgumiem</h2>
            <TableScroll>
              <table className={TABLE_CLASS}>
                <thead>
                  <tr className={HEAD_ROW_CLASS}>
                    <th className="p-3 font-semibold">Pieslēgums</th><th className="p-3 font-semibold">Pieprasījumi</th>
                    <th className="p-3 font-semibold">Kļūdas</th><th className="p-3 font-semibold">Vid. laiks</th>
                  </tr>
                </thead>
                <tbody>
                  {stats.connections.map((row) => (
                    <tr key={row.sourceId ?? "none"} className={ROW_CLASS}>
                      <td className="p-3 text-club-navy"><ConnectionLink entryId={row.sourceId === null ? undefined : entryIds.get(row.sourceId)}>{nameOf(row.sourceId)}</ConnectionLink></td>
                      <td className="p-3">{formatCount(row.requests)}</td>
                      <td className={cn("p-3", row.failed > 0 && "font-semibold text-club-red")}>{formatCount(row.failed)}</td>
                      <td className="p-3">{formatSeconds(row.averageMs)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </TableScroll>
          </section>

          <section aria-labelledby="requests-slowest" className="mb-8">
            <h2 id="requests-slowest" className="mb-3 text-lg font-extrabold text-club-navy">Visu lēnākās lapas</h2>
            <p className="mb-2 text-xs text-slate-400">{SLOWEST_PAGES_LIMIT} lapas ar lielāko vidējo laiku; adrese bez parametriem.</p>
            <TableScroll>
              <table className={TABLE_CLASS}>
                <thead>
                  <tr className={HEAD_ROW_CLASS}>
                    <th className="p-3 font-semibold">Lapa</th><th className="p-3 font-semibold">Mērķis</th>
                    <th className="p-3 font-semibold">Pieprasījumi</th><th className="p-3 font-semibold">Vid. laiks</th>
                  </tr>
                </thead>
                <tbody>
                  {stats.slowest.map((row) => (
                    <tr key={`${row.host}${row.path}|${row.purpose}`} className={ROW_CLASS}>
                      <td className="break-all p-3 text-club-navy">{row.host}{row.path}</td>
                      <td className="p-3 text-slate-500">{purposeLabel(row.purpose)}</td>
                      <td className="p-3">{formatCount(row.requests)}</td>
                      <td className="p-3">{formatSeconds(row.averageMs)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </TableScroll>
          </section>

          <section aria-labelledby="requests-latest" className="mb-8">
            <h2 id="requests-latest" className="mb-3 text-lg font-extrabold text-club-navy">Pēdējie pieprasījumi</h2>
            <p className="mb-2 text-xs text-slate-400">Jaunākie {LATEST_REQUESTS_LIMIT}.</p>
            <TableScroll>
              <table className={TABLE_CLASS}>
                <thead>
                  <tr className={HEAD_ROW_CLASS}>
                    <th className="p-3 font-semibold">Laiks</th><th className="p-3 font-semibold">Ielāde</th>
                    <th className="p-3 font-semibold">Pieslēgums</th><th className="p-3 font-semibold">Mērķis</th>
                    <th className="p-3 font-semibold">Atbilde</th><th className="p-3 text-right font-semibold">ms</th>
                  </tr>
                </thead>
                <tbody>
                  {stats.latest.map((row) => (
                    <tr key={row.id} className={ROW_CLASS}>
                      <td className="whitespace-nowrap p-3 text-slate-500">{formatRunTime(row.startedAt)}</td>
                      <td className="p-3">
                        <TextLink href={`/admin/ielade/parbaude?run=${row.runId}`} className="whitespace-nowrap font-semibold text-club-red">{formatRunShort(row.runStartedAt)}</TextLink>
                      </td>
                      <td className="p-3 text-slate-500">{nameOf(row.sourceId)}</td>
                      <td className="p-3 text-slate-500">{purposeLabel(row.purpose)}</td>
                      <td className={cn("p-3", isFailed(row.outcome) && "font-semibold text-club-red")}>{answerText(row)}</td>
                      <td className="p-3 text-right">{formatCount(row.durationMs)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </TableScroll>
          </section>
        </>
      )}
    </div>
  );
}
