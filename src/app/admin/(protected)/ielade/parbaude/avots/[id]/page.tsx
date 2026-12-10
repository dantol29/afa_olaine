import { notFound } from "next/navigation";
import { Suspense } from "react";

import { TextLink } from "@/components/admin/text-link";
import { SourceCheck } from "@/components/admin/sync/source-check";
import { loadConnectionRows, loadRunningSince, loadSourceCheck } from "@/lib/admin-sync-data";
import { formatClock } from "@/lib/admin-sync/outcome";
import { sourceTypeLabel } from "@/lib/source-types";

import { IeladeTabs } from "../../../ielade-tabs";

// «Pārbaudīt tagad»: the source is read as the page opens and its games are set against the database. Nothing is
// written until «Saglabāt». Links to this page never prefetch (AdminLink), so the source is read only when asked.

async function Check({ sourceId }: { sourceId: number }) {
  const [loaded, since] = await Promise.all([loadSourceCheck(sourceId), loadRunningSince()]);
  if (loaded.state === "gone") return <p role="alert" className="font-semibold text-club-red">Avots nav atrasts.</p>;
  if (loaded.state === "error") {
    return <p role="alert" className="rounded-xl bg-white p-5 text-sm font-semibold text-club-red shadow-sm">Avots nav nolasīts: {loaded.error}. Nekas nav saglabāts.</p>;
  }
  return <SourceCheck sourceId={sourceId} preview={loaded.preview} runningSince={since === null ? null : formatClock(since)} />;
}

export default async function SourceCheckPage({ params }: { params: Promise<{ id: string }> }) {
  const sourceId = Number((await params).id);
  const connection = (await loadConnectionRows()).find((row) => row.id === sourceId);
  if (!connection) notFound();
  return (
    <div className="max-w-5xl">
      <h1 className="mb-1 text-2xl font-extrabold text-club-navy">Ielāde</h1>
      <IeladeTabs active="parbaude" />
      <h2 className="text-lg font-extrabold text-club-navy">Pārbaude: {sourceTypeLabel(connection.type)} · {connection.entryName}</h2>
      <p className="mb-4 text-sm text-slate-500">
        {connection.championshipName} · Pārbaude neko neieraksta. ·{" "}
        <TextLink href={`/admin/cempionati/pieteikums/${connection.entryId}?tab=avoti`} className="font-semibold text-club-red">Labot avotu</TextLink>
      </p>
      <Suspense fallback={<p role="status" className="text-sm text-slate-500">Lasa avotu…</p>}>
        <Check sourceId={sourceId} />
      </Suspense>
    </div>
  );
}
