import { ConnectionLink } from "@/components/admin/connection-link";
import { CountLabel } from "@/components/admin/count-label";
import { TEXT_LINK_CLASS, TextLink } from "@/components/admin/text-link";
import { QuickScoreForm } from "@/components/admin/quick-score-form";
import { RunAllButton } from "@/components/admin/sync/run-all-button";
import { HelpTip } from "@/components/admin/help-tip";
import { type AttentionGroup, type AttentionGroupKey, loadAttention } from "@/lib/admin-attention";
import type { HelpKey } from "@/lib/admin-help-texts";
import { GAME_TITLE_WRAP_CLASS, keepNumberWithName } from "@/lib/game-title-wrap";
import { requireAdmin } from "@/lib/admin-session";
import { countOpenProposals, loadHomeSources, loadScheduledSources } from "@/lib/admin-sync-data";
import { summarizeLoading } from "@/lib/admin-sync/home-summary";
import { formatRunShort } from "@/lib/admin-sync/run-format";

import { saveQuickScore } from "./speles/actions";

const GROUP_HELP: Record<AttentionGroupKey, HelpKey> = {
  goals: "home.warnGoals", outside: "home.warnLineup", side: "home.warnSide", venue: "home.warnVenue",
  withoutTeam: "player.withoutTeam", namesakes: "player.namesake", staffPlayer: "staff.samePlayer",
  finished: "home.finishedChampionship", draftSeason: "home.draftSeason",
  teamClash: "home.warnTeamClash", stale: "home.warnStale", standings: "home.warnStandings", standingsSlow: "home.warnStandings",
  tooOld: "home.tooOld", unlinkedTeam: "home.unlinkedTeam", noLogo: "home.noLogo",
};

// Sākums (Uzmanību): what needs a look, computed now and stored nowhere. Each block is hidden when empty; when
// nothing is left the page says so. «Ielāde» is one line about the background loads, a line for each connection that
// needs a look, the open questions and suggestions, and the button that starts a whole run; the rest is on
// Ielāde → Pārbaude.

/** `urgent`: warnings the admin can clear (counted at «Sākums» in the menu), not the hints. */
function Groups({ heading, groups, urgent }: { heading: string; groups: AttentionGroup[]; urgent?: boolean }) {
  if (groups.length === 0) return null;
  return (
    <section className="mb-8">
      <h2 className="mb-3 text-lg font-extrabold text-fg">
        <CountLabel label={heading} count={groups.reduce((sum, group) => sum + group.items.length + group.hiddenCount, 0)} tone={urgent ? "attention" : "quiet"} />
      </h2>
      <div className="space-y-4">
        {groups.map((group) => (
          <div key={group.key} className="rounded-xl bg-surface p-5 shadow-sm">
            <h3 className="mb-3 flex items-start gap-1 text-sm font-semibold text-fg">
              <span><CountLabel label={group.title} count={group.items.length + group.hiddenCount} /></span>
              <HelpTip topic={GROUP_HELP[group.key]} label={group.title} />
            </h3>
            <ul className="divide-y divide-line text-sm">
              {group.items.map((item) => (
                <li key={item.key} className="flex flex-wrap items-center justify-between gap-2 py-2">
                  <span className="text-fg-subtle">{item.text}</span>
                  <span className="flex gap-3">
                    {item.links.map((link) => link.external
                      ? <a key={link.href} href={link.href} target="_blank" rel="noreferrer" className={`text-xs font-semibold text-brand ${TEXT_LINK_CLASS}`}>{link.label}</a>
                      : <TextLink key={link.href} href={link.href} className="text-xs font-semibold text-brand">{link.label}</TextLink>)}
                  </span>
                </li>
              ))}
            </ul>
            {group.hiddenCount > 0 && (
              <p className="mt-2 text-xs text-fg-subtle">
                {group.moreHref
                  ? <TextLink href={group.moreHref} className="font-semibold text-brand">un vēl {group.hiddenCount} — rādīt visus</TextLink>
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
  const [{ warnings, hints, gamesWithoutScore, hiddenScorelessCount }, { sources, lastWholeRun }, open, scheduled] = await Promise.all([
    loadAttention(), loadHomeSources(), countOpenProposals(), loadScheduledSources(),
  ]);
  const loading = summarizeLoading(sources, open.questions, lastWholeRun);
  const isEmpty = warnings.length === 0 && hints.length === 0 && gamesWithoutScore.length === 0 && loading.attention.length === 0
    && loading.run === null && open.questions === 0 && open.suggestions === 0;

  return (
    <div className="max-w-4xl">
      <h1 className="mb-6 text-2xl font-extrabold text-fg">Uzmanību</h1>
      {isEmpty && <p className="mb-8 rounded-xl bg-surface p-8 text-center text-sm font-semibold text-fg shadow-sm">Viss kārtībā: nekam nav vajadzīga uzmanība.</p>}

      <section className="mb-8" aria-label="Ielāde">
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl bg-surface p-5 text-sm shadow-sm">
          <p className="text-fg">
            <span className="font-semibold">Ielāde: {loading.state}</span>
            {loading.lastAt !== null && <> · pēdējā <span className="whitespace-nowrap">{formatRunShort(loading.lastAt)}</span></>}
            {" · "}
            <span className="whitespace-nowrap">
              <TextLink href="/admin/ielade/parbaude" className="font-semibold text-brand">Skatīt</TextLink> <HelpTip topic="home.loading" label="Ielāde" />
            </span>
          </p>
          <RunAllButton sources={scheduled} />
        </div>
        {(loading.run !== null || loading.attention.length > 0) && (
          <ul className="mt-2 divide-y divide-line rounded-xl bg-surface px-5 text-sm shadow-sm">
            {loading.run !== null && (
              <li className="py-2 text-fg-subtle">
                <TextLink href="/admin/ielade/parbaude" className="font-semibold text-fg">Visa ielāde</TextLink>
                {": "}<span className="text-brand">{loading.run}</span>
              </li>
            )}
            {loading.attention.map((source) => (
              <li key={source.id} className="py-2 text-fg-subtle">
                <ConnectionLink entryId={source.entryId} className="font-semibold text-fg">{source.label}</ConnectionLink>
                {": "}<span className="text-brand">{source.problems.join(" · ")}</span>
              </li>
            ))}
          </ul>
        )}
        {(open.questions > 0 || open.suggestions > 0) && (
          <p className="mt-2 flex flex-wrap items-center gap-5 px-5 text-sm font-semibold text-brand">
            {open.questions > 0 && <TextLink href="/admin/ielade/parbaude"><CountLabel label="Atvērti jautājumi" count={open.questions} tone="attention" /></TextLink>}
            {open.suggestions > 0 && <TextLink href="/admin/ielade/ieteikumi"><CountLabel label="Ieteikumi" count={open.suggestions} tone="attention" /></TextLink>}
            <HelpTip topic="ielade.questionsAndSuggestions" label="Atvērti jautājumi un ieteikumi" className="-ml-3" />
          </p>
        )}
      </section>

      {gamesWithoutScore.length > 0 && (
        <section className="mb-8">
          <h2 className="mb-3 text-lg font-extrabold text-fg">
            <CountLabel label="Spēles bez rezultāta" count={gamesWithoutScore.length + hiddenScorelessCount} tone="attention" />{" "}
            <HelpTip topic="home.gamesWithoutScore" label="Spēles bez rezultāta" />
          </h2>
          <ul className="divide-y divide-line rounded-xl bg-surface px-5 text-sm shadow-sm">
            {gamesWithoutScore.map((game) => (
              <li key={game.id} className="flex flex-wrap items-center justify-between gap-3 py-3">
                <span>
                  <TextLink href={`/admin/speles/${game.id}`} className={`font-semibold text-fg ${GAME_TITLE_WRAP_CLASS}`}>{keepNumberWithName(game.title)}</TextLink>
                  <span className="block text-xs text-fg-subtle">{game.when} · {game.championship}</span>
                </span>
                <QuickScoreForm game={game.title} action={saveQuickScore.bind(null, game.id)} />
              </li>
            ))}
          </ul>
          {hiddenScorelessCount > 0 && <p className="mt-2 text-xs text-fg-subtle"><TextLink href="/admin/speles?bezrez=1" className="font-semibold text-brand">un vēl {hiddenScorelessCount} — rādīt visas</TextLink></p>}
        </section>
      )}

      <Groups heading="Brīdinājumi" groups={warnings} urgent />
      <Groups heading="Padomi par datiem" groups={hints} />
    </div>
  );
}
