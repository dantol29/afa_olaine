import { Busy } from "@/components/admin/spinner";
import { StartRunButton } from "@/components/admin/sync/run-all-button";
import { RunRefresh } from "@/components/admin/sync/run-refresh";
import { TextLink } from "@/components/admin/text-link";
import { waitingLines, WAITING_TITLE, type WaitingGames } from "@/lib/admin-sync/waiting-games";
import { loadWaitingGamesNow } from "@/app/admin/(protected)/ielade/actions";

// At the top of the questions: the answers are saved, but the games they held back are made only by a load.

export function WaitingGamesBlock({ waiting, sources, runningHref }: {
  waiting: WaitingGames;
  sources: { id: number; label: string }[];
  /** The page of the load that is going on now, if one is. */
  runningHref: string | null;
}) {
  return (
    <section aria-label="Spēles gaida ielādi" className="mb-8 rounded-xl border-2 border-warning bg-warning-soft p-5 text-sm text-fg-muted shadow-sm">
      <h2 className="mb-2 text-lg font-extrabold text-fg">{WAITING_TITLE}</h2>
      {waitingLines(waiting).map((line) => <p key={line} className="mb-1">{line}</p>)}
      <div className="mt-3">
        {runningHref === null ? (
          <StartRunButton label="Ielādēt spēles" action={loadWaitingGamesNow} sources={sources} />
        ) : (
          <p role="status" className="font-semibold text-fg">
            <Busy className="mr-3 text-warning">Notiek ielāde…</Busy>
            <TextLink href={runningHref} className="font-semibold text-brand">Skatīt gaitu</TextLink>
            <RunRefresh />
          </p>
        )}
      </div>
    </section>
  );
}
