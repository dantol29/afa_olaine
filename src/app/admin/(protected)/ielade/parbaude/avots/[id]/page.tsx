import { notFound, redirect } from "next/navigation";
import { Suspense } from "react";

import { Busy, Spinner } from "@/components/admin/spinner";
import { TextLink } from "@/components/admin/text-link";
import { ConnectStepBar } from "@/components/admin/sync/connect-step-bar";
import { RunRefresh } from "@/components/admin/sync/run-refresh";
import { SourceCheck } from "@/components/admin/sync/source-check";
import { requireAdmin } from "@/lib/admin-session";
import { loadConnectionRows, loadConnectionWizard, loadRunningSince, loadSourceCheck } from "@/lib/admin-sync-data";
import { formatClock } from "@/lib/admin-sync/outcome";
import { isSaving, takeSaveRefusal } from "@/lib/sync/run/live-progress";
import { sourceTypeLabel } from "@/lib/source-types";

import { IeladeTabs } from "../../../ielade-tabs";

// «Ielādēt…»: the source is read as the page opens and its games are set against the database. Nothing is
// written until «Saglabāt». Links to this page never prefetch (AppLink), so the source is read only when asked.

async function Check({ sourceId, wizardHref }: { sourceId: number; wizardHref?: string }) {
  const [loaded, since] = await Promise.all([loadSourceCheck(sourceId), loadRunningSince()]);
  if (loaded.state === "gone") return <p role="alert" className="font-semibold text-brand">Avots nav atrasts.</p>;
  if (loaded.state === "error") {
    return <p role="alert" className="rounded-xl bg-surface p-5 text-sm font-semibold text-brand shadow-sm">Avots nav nolasīts: {loaded.error}. Nekas nav saglabāts.</p>;
  }
  return <SourceCheck sourceId={sourceId} preview={loaded.preview} runningSince={since === null ? null : formatClock(since)} wizardHref={wizardHref} />;
}

export default async function SourceCheckPage({ params }: { params: Promise<{ id: string }> }) {
  await requireAdmin();
  const sourceId = Number((await params).id);
  const connection = (await loadConnectionRows()).find((row) => row.id === sourceId);
  if (!connection) notFound();
  // A source not yet connected goes on in the steps; a reload while its load runs lands there too.
  const wizard = await loadConnectionWizard(sourceId);
  const wizardHref = wizard.neverLoaded || wizard.unfinished ? `/admin/ielade/pieslegt/${sourceId}` : undefined;
  if (wizardHref && wizard.readsThis) redirect(wizardHref);
  const isBeingSaved = isSaving(sourceId);
  const refusal = isBeingSaved ? null : takeSaveRefusal(sourceId);
  return (
    <div className="max-w-5xl">
      <h1 className="mb-1 text-2xl font-extrabold text-fg">Ielāde</h1>
      <IeladeTabs active="parbaude" />
      <h2 className="text-lg font-extrabold text-fg">Mēģinājuma ielāde: {sourceTypeLabel(connection.type)} · {connection.entryName}</h2>
      <p className="mb-4 text-sm text-fg-subtle">
        {connection.championshipName} · Mēģinājums neko neieraksta. ·{" "}
        <TextLink href={`/admin/cempionati/pieteikums/${connection.entryId}?tab=avoti`} className="font-semibold text-brand">Labot avotu</TextLink>
      </p>
      {wizardHref && <ConnectStepBar current={1} />}
      {wizardHref && wizard.unfinished && (
        <p className="mb-3 text-sm"><TextLink href={wizardHref} className="font-semibold text-brand">Turpināt pieslēgšanu</TextLink></p>
      )}
      {refusal && <p role="alert" className="mb-3 rounded-xl bg-warning-soft p-3 text-sm font-semibold text-brand">Saglabāšana netika sākta: {refusal}</p>}
      {isBeingSaved ? (
        // Reloaded while «Saglabāt» is at work: the source is not read again, the page follows until the load starts.
        <p role="status" className="text-sm font-semibold text-fg"><Busy className="text-warning">Saglabāšana sākas: avotu pārbauda vēlreiz…</Busy><RunRefresh /></p>
      ) : (
      <Suspense fallback={<p role="status" className="text-sm text-fg-subtle"><Spinner className="mr-1.5 text-warning" />Lasa avota sarakstu: {sourceTypeLabel(connection.type)} · {connection.entryName} (1–2 lapas, parasti dažas sekundes)…</p>}>
        <Check sourceId={sourceId} wizardHref={wizardHref} />
      </Suspense>
      )}
    </div>
  );
}
