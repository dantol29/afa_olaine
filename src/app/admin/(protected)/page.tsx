import { ConnectionLink } from "@/components/admin/connection-link";
import { CountLabel } from "@/components/admin/count-label";
import { TEXT_LINK_CLASS, TextLink } from "@/components/admin/text-link";
import { QuickScoreForm } from "@/components/admin/quick-score-form";
import { RunAllButton } from "@/components/admin/sync/run-all-button";
import { SyncStatsPanel } from "@/components/admin/sync/stats-panel";
import { HelpTip } from "@/components/admin/help-tip";
import { type AttentionGroup, type AttentionGroupKey, loadAttention } from "@/lib/admin-attention";
import type { HelpKey } from "@/lib/admin-help-texts";
import { requireAdmin } from "@/lib/admin-session";
import { countOpenProposals, loadConnectionRows, loadScheduledSources, loadSyncStats } from "@/lib/admin-sync-data";
import { countsText, formatRunTime, statusLabel } from "@/lib/admin-sync/run-format";
import { sourceTypeLabel } from "@/lib/source-types";

import { saveQuickScore } from "./speles/actions";

const GROUP_HELP: Record<AttentionGroupKey, HelpKey> = {
  goals: "home.warnGoals", outside: "home.warnLineup", side: "home.warnSide", venue: "home.warnVenue",
  withoutTeam: "player.withoutTeam", namesakes: "player.namesake", staffPlayer: "staff.samePlayer",
  finished: "home.finishedChampionship", draftSeason: "home.draftSeason",
  teamClash: "home.warnTeamClash", stale: "home.warnStale", standings: "home.warnStandings", standingsSlow: "home.warnStandings",
  tooOld: "home.tooOld", unlinkedTeam: "home.unlinkedTeam", noLogo: "home.noLogo",
};

// Sākums (Uzmanību): what needs a look, computed now and stored nowhere. Each block is hidden when empty; when
// nothing is left the page says so. «Ielāde» sums up the background loads: open questions and suggestions, the last
// run of each automatic connection, and the button that starts a whole run.

/** `urgent`: warnings the admin can clear (counted at «Sākums» in the menu), not the hints. */
function Groups({ heading, groups, urgent }: { heading: string; groups: AttentionGroup[]; urgent?: boolean }) {
  if (groups.length === 0) return null;
  return (
    <section className="mb-8">
      <h2 className="mb-3 text-lg font-extrabold text-club-navy">
        <CountLabel label={heading} count={groups.reduce((sum, group) => sum + group.items.length + group.hiddenCount, 0)} tone={urgent ? "attention" : "quiet"} />
      </h2>
      <div className="space-y-4">
        {groups.map((group) => (
          <div key={group.key} className="rounded-xl bg-white p-5 shadow-sm">
            <h3 className="mb-3 flex items-start gap-1 text-sm font-semibold text-club-navy">
              <span><CountLabel label={group.title} count={group.items.length + group.hiddenCount} /></span>
              <HelpTip topic={GROUP_HELP[group.key]} label={group.title} />
            </h3>
            <ul className="divide-y divide-slate-100 text-sm">
              {group.items.map((item) => (
                <li key={item.key} className="flex flex-wrap items-center justify-between gap-2 py-2">
                  <span className="text-slate-600">{item.text}</span>
                  <span className="flex gap-3">
                    {item.links.map((link) => link.external
                      ? <a key={link.href} href={link.href} target="_blank" rel="noreferrer" className={`text-xs font-semibold text-club-red ${TEXT_LINK_CLASS}`}>{link.label}</a>
                      : <TextLink key={link.href} href={link.href} className="text-xs font-semibold text-club-red">{link.label}</TextLink>)}
                  </span>
                </li>
              ))}
            </ul>
            {group.hiddenCount > 0 && (
              <p className="mt-2 text-xs text-slate-400">
                {group.moreHref
                  ? <TextLink href={group.moreHref} className="font-semibold text-club-red">un vēl {group.hiddenCount} — rādīt visus</TextLink>
                  : <>un vēl {group.hiddenCount}</>}
              </p>
            )}
          </div>
        ))}
      </div>
    </section>
  );
}

export default async function AdminHomePage() {
  await requireAdmin();
  const [{ warnings, hints, gamesWithoutScore, hiddenScorelessCount }, connections, open, stats, scheduled] = await Promise.all([
    loadAttention(), loadConnectionRows(), countOpenProposals(), loadSyncStats(), loadScheduledSources(),
  ]);
  const automatic = connections.filter((connection) => connection.isScheduled);
  const isEmpty = warnings.length === 0 && hints.length === 0 && gamesWithoutScore.length === 0 && open.questions === 0 && open.suggestions === 0;

  return (
    <div className="max-w-4xl">
      <h1 className="mb-6 text-2xl font-extrabold text-club-navy">Uzmanību</h1>
      {isEmpty && <p className="rounded-xl bg-white p-8 text-center text-sm font-semibold text-club-navy shadow-sm">Viss kārtībā: nekam nav vajadzīga uzmanība.</p>}

      {connections.length > 0 && (
        <section className="mb-8" aria-label="Ielāde">
          <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
            <h2 className="text-lg font-extrabold text-club-navy"><span className="whitespace-nowrap">Ielāde <HelpTip topic="ielade.runResult" label="Ielāde" /></span></h2>
            <RunAllButton sources={scheduled} />
          </div>
          <div className="rounded-xl bg-white p-5 text-sm shadow-sm">
            <p className="flex flex-wrap gap-5 font-semibold text-club-red">
              <TextLink href="/admin/ielade/parbaude"><CountLabel label="Atvērti jautājumi" count={open.questions} tone="attention" /></TextLink>
              <TextLink href="/admin/ielade/ieteikumi"><CountLabel label="Ieteikumi" count={open.suggestions} tone="attention" /></TextLink>
              <HelpTip topic="ielade.questionsAndSuggestions" label="Atvērti jautājumi un ieteikumi" className="-ml-3" />
            </p>
            <ul className="mt-3 divide-y divide-slate-100">
              {automatic.map((connection) => (
                <li key={connection.id} className="py-2 text-slate-600">
                  <ConnectionLink entryId={connection.entryId} className="font-semibold text-club-navy">{sourceTypeLabel(connection.type)} · {connection.entryName}</ConnectionLink>
                  {": "}
                  {connection.lastRun ? `${formatRunTime(connection.lastRun.startedAt)} — ${statusLabel(connection.lastRun)}; ${countsText(connection.lastRun)}` : "vēl nav bijusi ielāde"}
                  {connection.lastRun?.errorText && <span className="text-club-red">; {connection.lastRun.errorText}</span>}
                </li>
              ))}
              {automatic.length === 0 && <li className="py-2 text-slate-400">Nav neviena avota ar automātisku ielādi.</li>}
            </ul>
          </div>
          <div className="mt-3"><SyncStatsPanel stats={stats} /></div>
        </section>
      )}

      {gamesWithoutScore.length > 0 && (
        <section className="mb-8">
          <h2 className="mb-3 text-lg font-extrabold text-club-navy">
            <CountLabel label="Spēles bez rezultāta" count={gamesWithoutScore.length + hiddenScorelessCount} tone="attention" />{" "}
            <HelpTip topic="home.gamesWithoutScore" label="Spēles bez rezultāta" />
          </h2>
          <ul className="divide-y divide-slate-100 rounded-xl bg-white px-5 text-sm shadow-sm">
            {gamesWithoutScore.map((game) => (
              <li key={game.id} className="flex flex-wrap items-center justify-between gap-3 py-3">
                <span>
                  <TextLink href={`/admin/speles/${game.id}`} className="font-semibold text-club-navy">{game.title}</TextLink>
                  <span className="block text-xs text-slate-500">{game.when} · {game.championship}</span>
                </span>
                <QuickScoreForm game={game.title} action={saveQuickScore.bind(null, game.id)} />
              </li>
            ))}
          </ul>
          {hiddenScorelessCount > 0 && <p className="mt-2 text-xs text-slate-400">un vēl {hiddenScorelessCount}</p>}
        </section>
      )}

      <Groups heading="Brīdinājumi" groups={warnings} urgent />
      <Groups heading="Ieteikumi" groups={hints} />
    </div>
  );
}
