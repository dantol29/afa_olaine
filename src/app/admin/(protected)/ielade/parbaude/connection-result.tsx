import { RunAlert } from "@/components/admin/sync/run-alert";
import { TextLink } from "@/components/admin/text-link";
import type { ConnectionRow } from "@/lib/admin-sync-data";
import { describeSourceRun, formatRunShort, NO_CHANGES_TEXT, openQuestionsText, RUNNING_LABEL } from "@/lib/admin-sync/run-format";

const LINK_CLASS = "block w-fit font-semibold text-club-red";

/** What one connection's last load says, only what is worth saying. `ofLatestRun`: its time is the one above the list. */
export function ConnectionResult({ connection, ofLatestRun }: { connection: ConnectionRow; ofLatestRun: boolean }) {
  const run = connection.lastRun;
  const outcome = run && describeSourceRun(run, connection.lastRunChanges);
  const going = outcome && !outcome.quiet && !outcome.trouble && run.status === "running";
  return (
    <span className="mt-0.5 block text-sm text-club-navy">
      {!run && <span className="block text-slate-500">vēl nav bijusi ielāde</span>}
      {run && !ofLatestRun && <span className="block text-xs text-slate-500">{formatRunShort(run.startedAt)}</span>}
      {outcome?.changes && <span className="block font-semibold">{outcome.changes}</span>}
      {outcome?.trouble && <RunAlert>{outcome.trouble}</RunAlert>}
      {outcome?.warning && <RunAlert>{outcome.warning}</RunAlert>}
      {going && <span className="block font-semibold">{RUNNING_LABEL}</span>}
      {outcome?.quiet && connection.openQuestions === 0 && <span className="block text-slate-500">✓ {NO_CHANGES_TEXT}</span>}
      {connection.openQuestions > 0
        ? <TextLink href="/admin/ielade/parbaude#jautajumi" className={LINK_CLASS}>{openQuestionsText(connection.openQuestions)}</TextLink>
        : outcome?.asked && <span className="block">{outcome.asked}</span>}
    </span>
  );
}
