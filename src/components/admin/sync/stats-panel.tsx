import { ConnectionLink } from "@/components/admin/connection-link";
import { HelpTip } from "@/components/admin/help-tip";
import type { SyncStats } from "@/lib/admin-sync-data";
import { formatRunTime } from "@/lib/admin-sync/run-format";
import { failedText, longestText, STATS_DAYS } from "@/lib/admin-sync/stats";

// The statistics of the loads: the state of each enabled connection and the totals of the last 7 days.

export function SyncStatsPanel({ stats }: { stats: SyncStats }) {
  const { week } = stats;
  return (
    <div className="rounded-xl bg-white p-5 text-sm shadow-sm">
      <h3 className="mb-2 text-sm font-semibold text-club-navy">Pieslēgumu <span className="whitespace-nowrap">stāvoklis <HelpTip topic="stats.connections" label="Pieslēgumu stāvoklis" /></span></h3>
      <ul className="divide-y divide-slate-100">
        {stats.connections.map((connection) => (
          <li key={connection.id} className="py-2 text-slate-600">
            <ConnectionLink entryId={connection.entryId} className="font-semibold text-club-navy">{connection.label}</ConnectionLink>
            {": pēdējā sekmīgā ielāde — "}{connection.lastSuccessAt === null ? "vēl nav bijusi" : formatRunTime(connection.lastSuccessAt)}
            {" · neveiksmes pēc kārtas: "}
            <span className={connection.failedInARow > 0 ? "font-semibold text-club-red" : undefined}>{failedText(connection.failedInARow)}</span>
            {" · atvērti jautājumi: "}{connection.openQuestions}
          </li>
        ))}
        {stats.connections.length === 0 && <li className="py-2 text-slate-400">Nav neviena avota ar automātisku ielādi.</li>}
      </ul>
      <h3 className="mb-2 mt-4 text-sm font-semibold text-club-navy">Pēdējās {STATS_DAYS} <span className="whitespace-nowrap">dienas <HelpTip topic="stats.week" label="Pēdējās dienas" /></span></h3>
      {week.runs === 0 ? <p className="text-slate-400">Ielāžu vēl nav bijis.</p> : (
        <p className="text-slate-600">
          Ielādes: {week.runs} · pieprasījumi avotiem: {week.requests} · pievienotas spēles: {week.added} · mainītas spēles: {week.changed}
          {" "}· jautājumi izveidoti: {week.questionsCreated}, aizvērti: {week.questionsClosed}
          {" "}· ilgākā ielāde: {longestText(week.longestMs)}
          {" "}· ar kļūdu: <span className={week.errorRuns > 0 ? "font-semibold text-club-red" : undefined}>{week.errorRuns}</span>, daļēji: {week.partialRuns}
        </p>
      )}
    </div>
  );
}
