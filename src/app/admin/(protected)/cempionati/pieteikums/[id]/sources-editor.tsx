"use client";

import { useActionState, useState } from "react";

import { RefusableDeleteButton } from "@/components/admin/refusable-delete-button";
import { SOURCE_TYPES, sourceType, sourceTypeLabel } from "@/lib/source-types";

import { createSource, deleteSource, updateSource } from "../../actions";

// Avoti of an entry: each connection is a type (LFF, Viola) with the named links of that type and "ieslēgts". The
// type is chosen once; another stage or type is a new connection. "Pārbaudīt tagad" (a check of this connection only)
// comes with the background sync.

type Source = {
  id: number;
  type: string;
  isEnabled: boolean;
  links: { name: string; url: string }[];
  lastRun: { status: string; startedAt: number; addedCount: number; autoChangedCount: number; proposalsCount: number; errorText: string | null } | null;
  games: number;
};

const FIELD_CLASS = "mt-1 w-full rounded-lg border border-slate-200 px-3 py-2 text-sm text-club-navy outline-none focus:border-club-red";
const RIGA_DATE_TIME = new Intl.DateTimeFormat("lv-LV", {
  timeZone: "Europe/Riga", day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit",
});
const RUN_STATUS_LABELS: Record<string, string> = { running: "notiek", success: "izdevās", partial: "daļēji", error: "kļūda" };

function LinkFields({ typeKey, links }: { typeKey: string; links: Source["links"] }) {
  const type = sourceType(typeKey);
  if (!type) return <p className="text-sm text-club-red">Nezināms avota veids „{typeKey}”.</p>;
  return (
    <>
      {type.links.map((link) => (
        <label key={link.name} className="mt-3 block text-sm font-semibold text-club-navy">
          {link.label}{link.required ? "" : " (nav obligāta)"}
          <input
            type="url"
            name={`link:${link.name}`}
            required={link.required}
            placeholder="https://"
            defaultValue={links.find((candidate) => candidate.name === link.name)?.url ?? ""}
            className={FIELD_CLASS}
          />
        </label>
      ))}
    </>
  );
}

function lastRunText(run: NonNullable<Source["lastRun"]>): string {
  const counts = `pievienots ${run.addedCount}, mainīts ${run.autoChangedCount}, jautājumi ${run.proposalsCount}`;
  return `${RIGA_DATE_TIME.format(new Date(run.startedAt))} — ${RUN_STATUS_LABELS[run.status] ?? run.status}; ${counts}${run.errorText ? `; ${run.errorText}` : ""}`;
}

function SourceCard({ source }: { source: Source }) {
  const [state, formAction, pending] = useActionState(updateSource.bind(null, source.id), undefined);
  return (
    <div className="rounded-xl bg-white p-4 shadow-sm">
      <div className="flex items-center justify-between gap-3">
        <h3 className="text-sm font-bold text-club-navy">
          {sourceTypeLabel(source.type)}
          <span className={source.isEnabled ? "ml-2 text-xs font-semibold text-club-red" : "ml-2 text-xs font-normal text-slate-400"}>
            {source.isEnabled ? "ieslēgts" : "izslēgts"}
          </span>
        </h3>
        <RefusableDeleteButton action={deleteSource.bind(null, source.id)} confirmMessage={`Dzēst ${sourceTypeLabel(source.type)} avotu?`} />
      </div>
      <p className="mt-1 text-xs text-slate-500">
        Pēdējā ielāde: {source.lastRun ? lastRunText(source.lastRun) : "vēl nav bijusi"} · Spēles no šī avota: {source.games}
      </p>
      <form action={formAction}>
        <LinkFields typeKey={source.type} links={source.links} />
        <label className="mt-3 flex items-center gap-2 text-sm font-semibold text-club-navy">
          <input type="checkbox" name="isEnabled" defaultChecked={source.isEnabled} />
          Ieslēgts (ielāde to lasa)
        </label>
        <div className="mt-3 flex flex-wrap items-center gap-3">
          <button
            type="submit"
            disabled={pending}
            className="rounded-lg bg-club-red px-4 py-2 text-sm font-semibold text-white transition hover:bg-club-red-dark disabled:opacity-50"
          >
            {pending ? "Saglabā..." : "Saglabāt"}
          </button>
          <button type="button" disabled className="rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm font-semibold text-club-navy disabled:opacity-50">
            Pārbaudīt tagad
          </button>
          <span className="text-xs text-slate-400">Pārbaude būs pieejama kopā ar ielādi fonā.</span>
        </div>
        {state?.error && <p role="alert" className="mt-2 text-sm font-semibold text-club-red">{state.error}</p>}
        {state?.message && <p role="status" className="mt-2 text-sm font-semibold text-club-navy">{state.message}</p>}
      </form>
    </div>
  );
}

function NewSourceForm({ entryId }: { entryId: number }) {
  const [state, formAction, pending] = useActionState(createSource.bind(null, entryId), undefined);
  const [typeKey, setTypeKey] = useState<string>(SOURCE_TYPES[0].key);
  return (
    <form action={formAction} className="max-w-xl rounded-xl bg-white p-4 shadow-sm">
      <h3 className="text-sm font-bold text-club-navy">Jauns avots</h3>
      <label className="mt-3 block text-sm font-semibold text-club-navy">
        Veids
        <select name="type" value={typeKey} onChange={(event) => setTypeKey(event.target.value)} className={FIELD_CLASS}>
          {SOURCE_TYPES.map((type) => <option key={type.key} value={type.key}>{type.label}</option>)}
        </select>
        <span className="mt-1 block text-xs font-normal text-slate-400">Veidu vēlāk mainīt nevar: citam posmam vai veidam pievieno jaunu avotu.</span>
      </label>
      <LinkFields key={typeKey} typeKey={typeKey} links={[]} />
      <label className="mt-3 flex items-center gap-2 text-sm font-semibold text-club-navy">
        <input type="checkbox" name="isEnabled" />
        Ieslēgts (ielāde to lasa)
      </label>
      <button
        type="submit"
        disabled={pending}
        className="mt-3 rounded-lg bg-club-red px-4 py-2 text-sm font-semibold text-white transition hover:bg-club-red-dark disabled:opacity-50"
      >
        + Pievienot
      </button>
      {state?.error && <p role="alert" className="mt-2 text-sm font-semibold text-club-red">{state.error}</p>}
      {state?.message && <p role="status" className="mt-2 text-sm font-semibold text-club-navy">{state.message}</p>}
    </form>
  );
}

export function SourcesEditor({ entryId, sources }: { entryId: number; sources: Source[] }) {
  return (
    <div className="flex max-w-xl flex-col gap-4">
      {sources.map((source) => <SourceCard key={source.id} source={source} />)}
      {sources.length === 0 && (
        <p className="rounded-xl bg-white p-6 text-center text-sm text-slate-400 shadow-sm">Avotu nav: pieteikumu kārto tikai ar roku.</p>
      )}
      <NewSourceForm entryId={entryId} />
    </div>
  );
}
