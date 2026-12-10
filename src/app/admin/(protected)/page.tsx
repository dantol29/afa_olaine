import { AdminLink } from "@/components/admin/admin-link";
import { QuickScoreForm } from "@/components/admin/quick-score-form";
import { RunButton } from "@/components/admin/sync/run-button";
import { SyncStatsPanel } from "@/components/admin/sync/stats-panel";
import { type AttentionGroup, loadAttention } from "@/lib/admin-attention";
import { countOpenProposals, loadConnectionRows, loadSyncStats } from "@/lib/admin-sync-data";
import { countsText, formatRunTime, statusLabel } from "@/lib/admin-sync/run-format";
import { sourceTypeLabel } from "@/lib/source-types";

import { startFullRun } from "./ielade/actions";
import { saveQuickScore } from "./speles/actions";

// Sākums (Uzmanību): what needs a look, computed now and stored nowhere. Each block is hidden when empty; when
// nothing is left the page says so. «Ielāde» sums up the background loads: open questions and suggestions, the last
// run of each enabled connection, and the button that starts a whole run.

function Groups({ heading, groups }: { heading: string; groups: AttentionGroup[] }) {
  if (groups.length === 0) return null;
  return (
    <section className="mb-8">
      <h2 className="mb-3 text-lg font-extrabold text-club-navy">{heading}</h2>
      <div className="space-y-4">
        {groups.map((group) => (
          <div key={group.key} className="rounded-xl bg-white p-5 shadow-sm">
            <h3 className="mb-3 text-sm font-semibold text-club-navy">{group.title}</h3>
            <ul className="divide-y divide-slate-100 text-sm">
              {group.items.map((item) => (
                <li key={item.key} className="flex flex-wrap items-center justify-between gap-2 py-2">
                  <span className="text-slate-600">{item.text}</span>
                  <span className="flex gap-3">
                    {item.links.map((link) => (
                      <AdminLink key={link.href} href={link.href} className="text-xs font-semibold text-club-red hover:underline">{link.label}</AdminLink>
                    ))}
                  </span>
                </li>
              ))}
            </ul>
            {group.hiddenCount > 0 && <p className="mt-2 text-xs text-slate-400">un vēl {group.hiddenCount}</p>}
          </div>
        ))}
      </div>
    </section>
  );
}

export default async function AdminHomePage() {
  const [{ warnings, hints, gamesWithoutScore, hiddenScorelessCount }, connections, open, stats] = await Promise.all([
    loadAttention(), loadConnectionRows(), countOpenProposals(), loadSyncStats(),
  ]);
  const enabled = connections.filter((connection) => connection.isEnabled);
  const isEmpty = warnings.length === 0 && hints.length === 0 && gamesWithoutScore.length === 0 && open.questions === 0 && open.suggestions === 0;

  return (
    <div className="max-w-4xl">
      <h1 className="mb-6 text-2xl font-extrabold text-club-navy">Uzmanību</h1>
      {isEmpty && <p className="rounded-xl bg-white p-8 text-center text-sm font-semibold text-club-navy shadow-sm">Viss kārtībā: nekam nav vajadzīga uzmanība.</p>}

      {connections.length > 0 && (
        <section className="mb-8" aria-label="Ielāde">
          <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
            <h2 className="text-lg font-extrabold text-club-navy">Ielāde</h2>
            <RunButton label="Palaist ielādi tagad" action={startFullRun} />
          </div>
          <div className="rounded-xl bg-white p-5 text-sm shadow-sm">
            <p className="text-club-navy">
              Atvērti jautājumi: <AdminLink href="/admin/ielade/parbaude" className="font-semibold text-club-red hover:underline">{open.questions}</AdminLink>
              {" "}· ieteikumi: <AdminLink href="/admin/ielade/ieteikumi" className="font-semibold text-club-red hover:underline">{open.suggestions}</AdminLink>
            </p>
            <ul className="mt-3 divide-y divide-slate-100">
              {enabled.map((connection) => (
                <li key={connection.id} className="py-2 text-slate-600">
                  <span className="font-semibold text-club-navy">{sourceTypeLabel(connection.type)} · {connection.entryName}</span>
                  {": "}
                  {connection.lastRun ? `${formatRunTime(connection.lastRun.startedAt)} — ${statusLabel(connection.lastRun.status)}; ${countsText(connection.lastRun)}` : "vēl nav bijusi ielāde"}
                  {connection.lastRun?.errorText && <span className="text-club-red">; {connection.lastRun.errorText}</span>}
                </li>
              ))}
              {enabled.length === 0 && <li className="py-2 text-slate-400">Nav neviena ieslēgta pieslēguma.</li>}
            </ul>
          </div>
          <div className="mt-3"><SyncStatsPanel stats={stats} /></div>
        </section>
      )}

      {gamesWithoutScore.length > 0 && (
        <section className="mb-8">
          <h2 className="mb-3 text-lg font-extrabold text-club-navy">Spēles bez rezultāta</h2>
          <ul className="divide-y divide-slate-100 rounded-xl bg-white px-5 text-sm shadow-sm">
            {gamesWithoutScore.map((game) => (
              <li key={game.id} className="flex flex-wrap items-center justify-between gap-3 py-3">
                <span>
                  <AdminLink href={`/admin/speles/${game.id}`} className="font-semibold text-club-navy hover:underline">{game.title}</AdminLink>
                  <span className="block text-xs text-slate-500">{game.when} · {game.championship}</span>
                </span>
                <QuickScoreForm action={saveQuickScore.bind(null, game.id)} />
              </li>
            ))}
          </ul>
          {hiddenScorelessCount > 0 && <p className="mt-2 text-xs text-slate-400">un vēl {hiddenScorelessCount}</p>}
        </section>
      )}

      <Groups heading="Brīdinājumi" groups={warnings} />
      <Groups heading="Ieteikumi" groups={hints} />
    </div>
  );
}
