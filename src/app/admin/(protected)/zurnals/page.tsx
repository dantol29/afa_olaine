import { AdminLink } from "@/components/admin/admin-link";
import { TableScroll } from "@/components/admin/table-scroll";
import { HelpTip } from "@/components/admin/help-tip";
import { JournalLines, JournalSubject, JournalWho } from "@/components/admin/journal-words";
import { ACTOR_LABELS, formatJournalTime, whoOf } from "@/lib/admin-journal-format";
import { JOURNAL_PAGE_SIZE, loadAdminNames, loadConnectionNames, loadJournal, loadJournalTables, parseJournalFilters } from "@/lib/admin-journal";
import { requireAdmin } from "@/lib/admin-session";
import { headline } from "@/lib/journal-words/describe";
import { journalTableLabel, MIGRATION_TABLE } from "@/lib/journal-words/dictionary";
import { loadJournalEntries } from "@/lib/journal-words/lookup";
import { compareLatvian } from "@/lib/ordering";
import { cn } from "@/lib/utils";

import { PeriodFilter } from "../speles/period-filter";
import { RecordFilter } from "./record-filter";

// Žurnāls: every change of club data and every click on the sync, newest first. The filters are plain form fields sent by "Rādīt" (GET), so a
// filtered journal has its own address; "Rādīt vēl" continues after the last row shown.

const FIELD_CLASS = "mt-1.5 rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm text-club-navy outline-none focus:border-club-red";

function whoValue(filters: ReturnType<typeof parseJournalFilters>): string {
  if (!filters.who) return "";
  return filters.who.sourceId === null ? filters.who.actor : `sync:${filters.who.sourceId}`;
}

export default async function AdminJournalPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  await requireAdmin();
  const params = await searchParams;
  const filters = parseJournalFilters(params);
  const [{ rows, hasMore }, tables, connections, people] = await Promise.all([loadJournal(filters), loadJournalTables(), loadConnectionNames(), loadAdminNames()]);
  const words = await loadJournalEntries(rows);
  // The filtered table is offered even without a row, or the list would show «visas» while the filter says otherwise.
  const tableChoices = [...new Set([...tables, ...(filters.table ? [filters.table] : [])])]
    .map((table) => ({ value: table, label: journalTableLabel(table) }))
    .sort((a, b) => compareLatvian(a.label, b.label));

  // The address of the next page: the same filters, continuing after the last row shown.
  const next = new URLSearchParams();
  for (const name of ["tabula", "ieraksts", "kas", "no", "lidz"]) {
    const value = [params[name]].flat()[0];
    if (value) next.set(name, value);
  }
  // The same filters without the one record.
  const allRecords = new URLSearchParams(next);
  allRecords.delete("ieraksts");
  const record = filters.recordKey
    ? { key: filters.recordKey, name: words[0] ? headline(words[0]) : "izvēlētais ieraksts", clearHref: `/admin/zurnals?${allRecords}` }
    : null;
  if (rows.length > 0) next.set("pirms", String(rows[rows.length - 1].id));

  return (
    <div>
      <h1 className="mb-6 text-2xl font-extrabold text-club-navy">Žurnāls</h1>

      <form method="get" className="mb-6 flex flex-wrap items-end gap-3 rounded-xl bg-white p-4 shadow-sm">
        {/* Keyed by the address, so "Rādīt" and "back" show the filter that was applied. */}
        <RecordFilter
          key={`${filters.table}:${filters.recordKey}`}
          tables={tableChoices}
          table={filters.table ?? ""}
          record={record}
          fieldClass={FIELD_CLASS}
        />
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
        <HelpTip topic="journal.filters" label="Filtri" className="mb-2" />
      </form>

      <TableScroll size="wide">
        <table className="w-full overflow-hidden rounded-xl bg-white text-left text-sm shadow-sm">
          <thead>
            <tr className="border-b border-slate-200 text-slate-400">
              <th className="p-4 font-semibold">Kad</th>
              <th className="p-4 font-semibold">Kas</th>
              <th className="p-4 font-semibold"><span className="whitespace-nowrap">Ko <HelpTip topic="journal.table" label="Žurnāla tabula" /></span></th>
              <th className="p-4 font-semibold">Izmaiņas</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((row, index) => (
              <tr key={row.id} className="border-b border-slate-100 align-top last:border-0">
                <td className="whitespace-nowrap p-4 text-slate-500">{formatJournalTime(row.createdAt)}</td>
                <td className="p-4 text-slate-500"><JournalWho {...whoOf(row, people, row.connection)} /></td>
                <td className="p-4">
                  <JournalSubject
                    entry={words[index]}
                    href={row.table === MIGRATION_TABLE ? undefined : `/admin/zurnals?${new URLSearchParams({ tabula: row.table, ieraksts: row.recordKey })}`}
                  />
                </td>
                <td className="p-4 text-xs text-slate-500"><JournalLines entry={words[index]} /></td>
              </tr>
            ))}
            {rows.length === 0 && (
              <tr>
                <td colSpan={4} className="p-8 text-center text-slate-400">Izmaiņu nav. Izmēģiniet citus filtrus.</td>
              </tr>
            )}
          </tbody>
        </table>
      </TableScroll>
      {hasMore && (
        <AdminLink href={`/admin/zurnals?${next}`} className="mt-4 inline-block rounded-lg bg-club-red px-4 py-2 text-sm font-semibold text-white hover:bg-club-red-dark">
          Rādīt vēl {JOURNAL_PAGE_SIZE}
        </AdminLink>
      )}
    </div>
  );
}
