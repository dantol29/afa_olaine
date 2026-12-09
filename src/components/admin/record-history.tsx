import { ACTION_LABELS, ACTOR_LABELS, changeLines, formatJournalTime, tableLabel } from "@/lib/admin-journal-format";
import type { HistoryRow } from "@/lib/admin-record-history";

// The "Vēsture" tab of a card: one line per journal row with who changed what, and the changed fields as
// "was → became". A simple list; filters live on the journal screen.

export function RecordHistory({ rows }: { rows: HistoryRow[] }) {
  if (rows.length === 0) {
    return <p className="rounded-xl bg-white p-8 text-center text-sm text-slate-400 shadow-sm">Izmaiņu vēl nav.</p>;
  }
  return (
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
        {rows.map((row) => (
          <tr key={row.id} className="border-b border-slate-100 align-top last:border-0">
            <td className="whitespace-nowrap p-4 text-slate-500">{formatJournalTime(row.createdAt)}</td>
            <td className="p-4 text-slate-500">{ACTOR_LABELS[row.actor]}</td>
            <td className="p-4 font-semibold text-club-navy">
              {tableLabel(row.table)} — {ACTION_LABELS[row.action]}
            </td>
            <td className="p-4 text-xs text-slate-500">
              {changeLines(row).map((line) => <span key={line} className="block break-all">{line}</span>)}
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}
