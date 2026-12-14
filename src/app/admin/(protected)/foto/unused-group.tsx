"use client";

import Image from "next/image";
import { unstable_rethrow } from "next/navigation";
import { useState, useTransition } from "react";

import { AdminDialog, QUIET_BUTTON } from "@/components/admin/admin-dialog";
import { ConfirmDialog } from "@/components/admin/confirm-dialog";
import { NO_ANSWER_TEXT } from "@/components/admin/confirmed-action";
import { announceSaved } from "@/components/admin/saved-notice";
import { cn } from "@/lib/utils";

export type UnusedItem = {
  /** A record's id, or a file's path in the uploads folder. */
  key: number | string;
  src: string;
  added: string;
  source: string;
  /** A file of ours that goes when the item is deleted. */
  hasFile: boolean;
  isLeagueLogo: boolean;
};

const IRREVERSIBLE_TEXT = {
  records: "Atgriezt nevarēs. Ieraksts par dzēsto paliek Žurnālā.",
  files: "Atgriezt nevarēs. Par šiem failiem datubāzē ieraksta nav, un Žurnālā tie neparādīsies.",
};
const LEAGUE_LOGO_EFFECT = "Atlasītas čempionātu emblēmas: tās vairs nevarēs izvēlēties čempionāta formā.";

/** One list of the page with its own selection and delete; `remove` is the Server Action of its kind. */
export function UnusedGroup<Key extends number | string>({ kind, title, items, remove: removeAction }: {
  kind: "records" | "files";
  title: string;
  items: UnusedItem[];
  remove: (keys: Key[]) => Promise<{ error?: string; message?: string }>;
}) {
  const [picked, setPicked] = useState<ReadonlySet<number | string>>(new Set());
  const [viewed, setViewed] = useState<UnusedItem | null>(null);
  const [asking, setAsking] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  // An item that left the list (deleted, or used meanwhile) is no longer selected.
  const selected = items.filter((item) => picked.has(item.key));
  const files = selected.filter((item) => item.hasFile).length;
  const isAll = selected.length === items.length;

  const toggle = (key: number | string) => setPicked((current) => {
    const next = new Set(current);
    if (!next.delete(key)) next.add(key);
    return next;
  });

  const remove = () => startTransition(async () => {
    setError(null);
    try {
      const result = await removeAction(selected.map((item) => item.key as Key));
      if (result.error) {
        setError(result.error);
        return;
      }
      setAsking(false);
      setPicked(new Set());
      announceSaved(result.message);
    } catch (thrown) {
      unstable_rethrow(thrown);
      setError(NO_ANSWER_TEXT);
    }
  });

  return (
    <section>
      <h2 className="mb-1 text-lg font-extrabold text-club-navy">{title}</h2>
      <label className="mb-3 inline-flex min-h-9 items-center gap-2 text-sm font-semibold text-club-navy">
        <input
          type="checkbox"
          className="size-5 accent-[#fbb040]"
          checked={isAll}
          ref={(box) => { if (box) box.indeterminate = !isAll && selected.length > 0; }}
          onChange={() => setPicked(new Set(isAll ? [] : items.map((item) => item.key)))}
        />
        Atlasīt visus
      </label>

      <ul className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-5">
        {items.map((item) => (
          <li key={item.key} className={cn("relative min-w-0 border-2 bg-white", picked.has(item.key) ? "border-club-red" : "border-slate-200")}>
            <button type="button" onClick={() => setViewed(item)} className="relative block aspect-[3/2] w-full bg-club-gray-light">
              <Image src={item.src} alt={`${item.added}, apskatīt lielu`} fill sizes="(min-width: 1280px) 20vw, 50vw" className="object-contain" />
            </button>
            <label className="absolute top-0 left-0 grid size-11 place-items-center bg-black/55">
              <input type="checkbox" className="size-6 accent-[#fbb040]" checked={picked.has(item.key)} onChange={() => toggle(item.key)} />
              <span className="sr-only">Atlasīt: {item.added}, {item.source}</span>
            </label>
            <p className="px-2 py-2 text-sm break-words">
              <span className="block font-semibold text-club-navy">{item.added}</span>
              <span className="block text-slate-500">{item.source}</span>
            </p>
          </li>
        ))}
      </ul>

      {selected.length > 0 && (
        <div className="sticky bottom-0 mt-4 flex flex-wrap gap-3 border border-slate-200 bg-white p-4">
          <button
            type="button"
            onClick={() => { setError(null); setAsking(true); }}
            className="rounded-lg bg-red-700 px-4 py-2 text-sm font-semibold text-white transition hover:bg-red-800"
          >
            Dzēst atlasītos {selected.length}
          </button>
          <button type="button" onClick={() => setPicked(new Set())} className={QUIET_BUTTON}>Noņemt atlasi</button>
        </div>
      )}

      <ConfirmDialog
        open={asking}
        title={kind === "files" ? "Dzēst atlasītos failus?" : "Dzēst atlasītos foto?"}
        confirmLabel="Dzēst"
        pendingLabel="Dzēš…"
        pending={pending}
        error={error}
        siteEffects={selected.some((photo) => photo.isLeagueLogo) ? [LEAGUE_LOGO_EFFECT] : undefined}
        irreversible={IRREVERSIBLE_TEXT[kind]}
        danger
        onConfirm={remove}
        onClose={() => setAsking(false)}
      >
        {kind === "files" ? <p>No servera izdzēsīs failus: {files}.</p> : (
          <>
            <p>Atlasīti foto: {selected.length}.</p>
            {files > 0 && <p>No servera izdzēsīs arī failus: {files}.</p>}
            {files < selected.length && <p>Bez faila serverī: {selected.length - files}. Tiem izdzēsīs tikai ierakstu.</p>}
          </>
        )}
      </ConfirmDialog>

      <AdminDialog open={viewed !== null} title={viewed?.added ?? ""} onClose={() => setViewed(null)} size="screen">
        {viewed && (
          <>
            <p className="mb-2 text-slate-500 break-all">{viewed.source}</p>
            <div className="relative min-h-0 flex-1">
              <Image src={viewed.src} alt={viewed.added} fill sizes="100vw" className="object-contain" />
            </div>
          </>
        )}
      </AdminDialog>
    </section>
  );
}
