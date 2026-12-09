import { AdminLink } from "@/components/admin/admin-link";
import { ACTION_LABELS, ACTOR_LABELS, changeLines, formatJournalTime, tableLabel } from "@/lib/admin-journal-format";
import { JOURNAL_PAGE_SIZE, loadConnectionNames, loadJournal, loadJournalTables, parseJournalFilters } from "@/lib/admin-journal";
import { cn } from "@/lib/utils";

import { PeriodFilter } from "../speles/period-filter";

// Žurnāls: every change of club data, newest first. The filters are plain form fields sent by "Rādīt" (GET), so a
// filtered journal has its own address; "Rādīt vēl" continues after the last row shown.

const FIELD_CLASS = "mt-1.5 rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm text-club-navy outline-none focus:border-club-red";

function whoValue(filters: ReturnType<typeof parseJournalFilters>): string {
  if (!filters.who) return "";
  return filters.who.sourceId === null ? filters.who.actor : `sync:${filters.who.sourceId}`;
}

export default async function AdminJournalPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const params = await searchParams;
  const filters = parseJournalFilters(params);
  const [{ rows, hasMore }, tables, connections] = await Promise.all([loadJournal(filters), loadJournalTables(), loadConnectionNames()]);

  // The address of the next page: the same filters, continuing after the last row shown.
  const next = new URLSearchParams();
  for (const name of ["tabula", "ieraksts", "kas", "no", "lidz"]) {
    const value = [params[name]].flat()[0];
    if (value) next.set(name, value);
  }
  if (rows.length > 0) next.set("pirms", String(rows[rows.length - 1].id));

  return (
    <div>
      <h1 className="mb-6 text-2xl font-extrabold text-club-navy">Žurnāls</h1>

      <form method="get" className="mb-6 flex flex-wrap items-end gap-3 rounded-xl bg-white p-4 shadow-sm">
        <label className="block text-sm font-semibold text-club-navy">
          Tabula
          <select name="tabula" defaultValue={filters.table ?? ""} className={cn(FIELD_CLASS, "block")}>
            <option value="">visas</option>
            {tables.map((table) => <option key={table} value={table}>{tableLabel(table)}</option>)}
          </select>
        </label>
        <label className="block text-sm font-semibold text-club-navy">
          Ieraksts
          <input name="ieraksts" defaultValue={filters.recordKey ?? ""} placeholder="numurs" className={cn(FIELD_CLASS, "block w-28")} />
        </label>
        <label className="block text-sm font-semibold text-club-navy">
          Kas
          <select name="kas" defaultValue={whoValue(filters)} className={cn(FIELD_CLASS, "block")}>
            <option value="">visi</option>
            <option value="admin">{ACTOR_LABELS.admin}</option>
            <option value="sync">{ACTOR_LABELS.sync} (visi avoti)</option>
            {[...connections].map(([id, name]) => <option key={id} value={`sync:${id}`}>{ACTOR_LABELS.sync} — {name}</option>)}
            <option value="system">{ACTOR_LABELS.system}</option>
          </select>
        </label>
        <PeriodFilter from={filters.from ?? ""} to={filters.to ?? ""} />
        <button type="submit" className="rounded-lg bg-club-red px-4 py-2 text-sm font-semibold text-white hover:bg-club-red-dark">Rādīt</button>
      </form>

      <table className="w-full overflow-hidden rounded-xl bg-white text-left text-sm shadow-sm">
        <thead>
          <tr className="border-b border-slate-200 text-slate-400">
            <th className="p-4 font-semibold">Kad</th>
            <th className="p-4 font-semibold">Kas</th>
            <th className="p-4 font-semibold">Ko</th>
            <th className="p-4 font-semibold">Bija → kļuva</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <tr key={row.id} className="border-b border-slate-100 align-top last:border-0">
              <td className="whitespace-nowrap p-4 text-slate-500">{formatJournalTime(row.createdAt)}</td>
              <td className="p-4 text-slate-500">
                {ACTOR_LABELS[row.actor]}
                {row.connection && <span className="block text-xs">{row.connection}</span>}
              </td>
              <td className="p-4 font-semibold text-club-navy">
                {tableLabel(row.table)} <span className="font-normal text-slate-500">№ {row.recordKey}</span>
                <span className="block text-xs font-normal text-slate-500">{ACTION_LABELS[row.action]}</span>
              </td>
              <td className="p-4 text-xs text-slate-500">
                {changeLines(row).map((line) => <span key={line} className="block break-all">{line}</span>)}
              </td>
            </tr>
          ))}
          {rows.length === 0 && (
            <tr>
              <td colSpan={4} className="p-8 text-center text-slate-400">Izmaiņu nav. Izmēģiniet citus filtrus.</td>
            </tr>
          )}
        </tbody>
      </table>
      {hasMore && (
        <AdminLink href={`/admin/zurnals?${next}`} className="mt-4 inline-block rounded-lg bg-club-red px-4 py-2 text-sm font-semibold text-white hover:bg-club-red-dark">
          Rādīt vēl {JOURNAL_PAGE_SIZE}
        </AdminLink>
      )}
    </div>
  );
}
