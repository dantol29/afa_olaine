import { JournalLines, JournalSubject, JournalWho } from "@/components/admin/journal-words";
import { TableScroll } from "@/components/admin/table-scroll";
import { loadAdminNames, loadConnectionNames } from "@/lib/admin-journal";
import { emptyHistoryText, formatJournalTime, whoOf } from "@/lib/admin-journal-format";
import { loadHistoryStart, type HistoryRow } from "@/lib/admin-record-history";
import { loadJournalEntries } from "@/lib/journal-words/lookup";

// The "Vēsture" tab of a card: one line per journal row with who changed what, and the changed fields in words. A
// simple list; filters live on the journal screen.

/** `card`: whose history this is, so its own name is not repeated in every line. */
export async function RecordHistory({ rows, card }: { rows: HistoryRow[]; card: { table: string; key: string } }) {
  if (rows.length === 0) {
    return <p className="rounded-xl bg-white p-8 text-center text-sm text-slate-400 shadow-sm">{emptyHistoryText(await loadHistoryStart())}</p>;
  }
  const [words, people, connections] = await Promise.all([loadJournalEntries(rows, { card }), loadAdminNames(), loadConnectionNames()]);
  return (
    <TableScroll size="wide">
      <table className="w-full overflow-hidden rounded-xl bg-white text-left text-sm shadow-sm">
        <thead>
          <tr className="border-b border-slate-200 text-slate-400">
            <th className="p-4 font-semibold">Kad</th>
            <th className="p-4 font-semibold">Kas</th>
            <th className="p-4 font-semibold">Ko</th>
            <th className="p-4 font-semibold">Izmaiņas</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((row, index) => (
            <tr key={row.id} className="border-b border-slate-100 align-top last:border-0">
              <td className="whitespace-nowrap p-4 text-slate-500">{formatJournalTime(row.createdAt)}</td>
              <td className="p-4 text-slate-500">
                <JournalWho {...whoOf(row, people, row.sourceId === null ? null : connections.get(row.sourceId) ?? `avots ${row.sourceId}`)} />
              </td>
              <td className="p-4"><JournalSubject entry={words[index]} /></td>
              <td className="p-4 text-xs text-slate-500"><JournalLines entry={words[index]} /></td>
            </tr>
          ))}
        </tbody>
      </table>
    </TableScroll>
  );
}
