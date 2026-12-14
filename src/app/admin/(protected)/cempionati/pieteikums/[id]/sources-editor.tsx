"use client";

import { useState } from "react";

import { AdminLink } from "@/components/admin/admin-link";
import { useConfirmedForm } from "@/components/admin/confirmed-form";
import { DeleteAction } from "@/components/admin/delete-action";
import { DisabledReason } from "@/components/admin/disabled-reason";
import { SaveButton } from "@/components/admin/save-button";
import { TextLink } from "@/components/admin/text-link";
import { HelpTip } from "@/components/admin/help-tip";
import type { HelpKey } from "@/lib/admin-help-texts";
import { NEW_RECORD_EFFECTS, siteEffectLines } from "@/lib/admin-site-effects";
import { STANDINGS_LINK_NAME } from "@/lib/rules/home-championship";
import { hasUnsavedLinks, SOURCE_TYPES, sourceType, sourceTypeLabel, TEAM_LINK_NAME, TOURNAMENT_LINK_NAME } from "@/lib/source-types";

import { countsText, formatRunTime, statusLabel } from "@/lib/admin-sync/run-format";

import { createSource, deleteSource, updateSource } from "../../actions";

// Avoti of an entry: each connection is a type (LFF, Viola) with the named links of that type and «Ielādēt
// automātiski». The type is chosen once; another stage or type is a new connection. «Pārbaudīt tagad» opens the check
// of this connection: it reads the saved links and writes nothing until «Saglabāt» there.

type Source = {
  id: number;
  type: string;
  isScheduled: boolean;
  openProposals: number;
  links: { name: string; url: string }[];
  lastRun: { status: string; startedAt: number; addedCount: number; autoChangedCount: number; proposalsCount: number; errorText: string | null } | null;
  games: number;
  /** Still being connected: the steps can be taken up again. */
  unfinished: boolean;
  /** Why this connection cannot be deleted. */
  deleteBlocked: string | null;
};

const FIELD_CLASS = "mt-1 w-full rounded-lg border border-slate-200 px-3 py-2 text-sm text-club-navy outline-none focus:border-club-red";

const LINK_HELP: Readonly<Record<string, HelpKey>> = {
  [TEAM_LINK_NAME]: "source.linkTeam", [STANDINGS_LINK_NAME]: "source.linkTable", [TOURNAMENT_LINK_NAME]: "source.linkTournament",
};

function LinkFields({ typeKey, links }: { typeKey: string; links: Source["links"] }) {
  const type = sourceType(typeKey);
  if (!type) return <p className="text-sm text-club-red">Nezināms avota veids „{typeKey}”.</p>;
  return (
    <>
      {type.links.map((link) => (
        <label key={link.name} className="mt-3 block text-sm font-semibold text-club-navy">
          <span className="whitespace-nowrap">{link.label}{link.required ? "" : " (nav obligāta)"} {LINK_HELP[link.name] && <HelpTip topic={LINK_HELP[link.name]} label={link.label} />}</span>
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
  return `${formatRunTime(run.startedAt)} — ${statusLabel(run)}; ${countsText(run)}${run.errorText ? `; ${run.errorText}` : ""}`;
}

const CHECK_CLASS = "rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm font-semibold text-club-navy transition hover:border-club-red disabled:opacity-50";
const SCHEDULE_LABEL = "Ielādēt automātiski";
const SCHEDULE_HINT = "Ar atzīmi avotu lasa grafiks un «Palaist ielādi tagad»; bez tās — tikai ar roku, caur «Pārbaudīt tagad».";

function SourceCard({ source, entryId }: { source: Source; entryId: number }) {
  // The addresses as typed, once the admin touched one; compared with the saved ones. Forgotten after a save.
  const [typed, setTyped] = useState<Record<string, string>>({});
  const [isScheduled, setScheduled] = useState(source.isScheduled);
  // Taking a source off the schedule closes its open questions and suggestions: said before, asked on save.
  const closes = source.isScheduled && !isScheduled ? source.openProposals : 0;
  const { formRef, onSubmit, saveButton, state, dialog } = useConfirmedForm(updateSource.bind(null, source.id), {
    mode: "edit",
    title: `Saglabāt ${sourceTypeLabel(source.type)} avotu?`,
    effects: (changes) => siteEffectLines("source", changes),
    extra: () => closes > 0 && <p>Atvērtie jautājumi un ieteikumi ({closes}) tiks aizvērti kā novecojuši.</p>,
    onSaved: () => setTyped({}),
  });
  const unsavedLinks = hasUnsavedLinks(typed, source.links);
  // «Testēt tabulu» reads the saved table address, so it waits for one and for no unsaved edit of the addresses.
  const hasTable = sourceType(source.type)?.links.some((link) => link.name === STANDINGS_LINK_NAME) ?? false;
  const tableBlocked = !source.links.some((link) => link.name === STANDINGS_LINK_NAME)
    ? "Nav saglabātas tabulas adreses."
    : unsavedLinks && "Vispirms saglabājiet adreses.";
  return (
    <div className="rounded-xl bg-white p-4 shadow-sm">
      <div className="flex items-center justify-between gap-3">
        <h3 className="text-sm font-bold text-club-navy">
          {sourceTypeLabel(source.type)}
          <span className={source.isScheduled ? "ml-2 text-xs font-semibold text-club-red" : "ml-2 text-xs font-normal text-slate-400"}>
            {source.isScheduled ? "automātiski" : "tikai ar roku"}
          </span>
        </h3>
        <DeleteAction
          action={deleteSource.bind(null, source.id)}
          title={`Dzēst ${sourceTypeLabel(source.type)} avotu?`}
          what="Kopā tiek dzēstas tā saites."
          blocked={source.deleteBlocked}
        />
      </div>
      <p className="mt-1 text-xs text-slate-500">
        Pēdējā ielāde: {source.lastRun ? lastRunText(source.lastRun) : "vēl nav bijusi"} · Spēles no šī avota: <span className="whitespace-nowrap">{source.games} <HelpTip topic="source.status" label="Avota stāvoklis" /></span>
      </p>
      <form
        ref={formRef}
        onSubmit={onSubmit}
        onInput={(event) => {
          const field = event.target as HTMLInputElement;
          if (field.name.startsWith("link:")) setTyped((current) => ({ ...current, [field.name.slice("link:".length)]: field.value }));
        }}
      >
        <LinkFields typeKey={source.type} links={source.links} />
        <label className="mt-3 flex items-center gap-2 text-sm font-semibold text-club-navy">
          <input type="checkbox" name="isScheduled" checked={isScheduled} onChange={(event) => setScheduled(event.target.checked)} />
          <span><span className="whitespace-nowrap">{SCHEDULE_LABEL} <HelpTip topic="source.scheduled" label={SCHEDULE_LABEL} /></span></span>
        </label>
        <p className="mt-1 text-xs text-slate-400">{SCHEDULE_HINT}</p>
        {closes > 0 && <p className="mt-1 text-xs font-semibold text-amber-700">Saglabājot, atvērtie jautājumi un ieteikumi ({closes}) tiks aizvērti.</p>}
        <div className="mt-3 flex flex-wrap items-center gap-3">
          <SaveButton label="Saglabāt" {...saveButton} />
          <span className="inline-flex items-center gap-1">
            {unsavedLinks ? (
              <button type="button" disabled className={CHECK_CLASS}>Pārbaudīt tagad</button>
            ) : (
              <AdminLink href={`/admin/ielade/parbaude/avots/${source.id}`} className={CHECK_CLASS}>Pārbaudīt tagad</AdminLink>
            )}
            <HelpTip topic="source.checkNow" label="Pārbaudīt tagad" />
          </span>
          {source.unfinished && (
            <TextLink href={`/admin/ielade/pieslegt/${source.id}`} className="text-sm font-semibold text-club-red">Turpināt pieslēgšanu</TextLink>
          )}
          {hasTable && (
            <span className="inline-flex flex-wrap items-center gap-1">
              {tableBlocked ? (
                <button type="button" disabled className={CHECK_CLASS}>Testēt tabulu</button>
              ) : (
                <AdminLink href={`/admin/cempionati/pieteikums/${entryId}/tabula?avots=${source.id}`} className={CHECK_CLASS}>Testēt tabulu</AdminLink>
              )}
              <HelpTip topic="source.testTable" label="Testēt tabulu" />
              <DisabledReason text={tableBlocked} />
            </span>
          )}
        </div>
        {unsavedLinks && <p className="mt-2 text-xs font-semibold text-amber-700">Vispirms saglabājiet: pārbaude lasa saglabāto adresi.</p>}
        {state?.error && <p role="alert" className="mt-2 text-sm font-semibold text-club-red">{state.error}</p>}
        {dialog}
      </form>
    </div>
  );
}

function NewSourceForm({ entryId }: { entryId: number }) {
  const { formRef, onSubmit, saveButton, state, dialog } = useConfirmedForm(createSource.bind(null, entryId), {
    mode: "create",
    title: (data) => `Pievienot ${sourceTypeLabel(String(data.get("type")))} avotu?`,
    confirmLabel: "Pievienot",
    effects: NEW_RECORD_EFFECTS.source,
    clear: true,
  });
  const [typeKey, setTypeKey] = useState<string>(SOURCE_TYPES[0].key);
  return (
    <form ref={formRef} onSubmit={onSubmit} className="max-w-xl rounded-xl bg-white p-4 shadow-sm">
      <h3 className="text-sm font-bold text-club-navy">Jauns <span className="whitespace-nowrap">avots <HelpTip topic="source.type" label="Jauns avots" /></span></h3>
      <label className="mt-3 block text-sm font-semibold text-club-navy">
        Veids
        <select name="type" value={typeKey} onChange={(event) => setTypeKey(event.target.value)} className={FIELD_CLASS}>
          {SOURCE_TYPES.map((type) => <option key={type.key} value={type.key}>{type.label}</option>)}
        </select>
        <span className="mt-1 block text-xs font-normal text-slate-400">Veidu vēlāk mainīt nevar: citam posmam vai veidam pievieno jaunu avotu.</span>
      </label>
      <LinkFields key={typeKey} typeKey={typeKey} links={[]} />
      <label className="mt-3 flex items-center gap-2 text-sm font-semibold text-club-navy">
        <input type="checkbox" name="isScheduled" />
        <span><span className="whitespace-nowrap">{SCHEDULE_LABEL} <HelpTip topic="source.scheduled" label={SCHEDULE_LABEL} /></span></span>
      </label>
      <p className="mt-1 text-xs text-slate-400">Jaunu avotu vispirms pārbaudiet ar «Pārbaudīt tagad», tad atzīmējiet.</p>
      <SaveButton label="+ Pievienot" {...saveButton} className="mt-3" />
      {dialog}
      {state?.error && <p role="alert" className="mt-2 text-sm font-semibold text-club-red">{state.error}</p>}
    </form>
  );
}

export function SourcesEditor({ entryId, sources }: { entryId: number; sources: Source[] }) {
  return (
    <div className="flex max-w-xl flex-col gap-4">
      {sources.map((source) => <SourceCard key={source.id} source={source} entryId={entryId} />)}
      {sources.length === 0 && (
        <p className="rounded-xl bg-white p-6 text-center text-sm text-slate-400 shadow-sm">Avotu nav: pieteikumu kārto tikai ar roku.</p>
      )}
      <NewSourceForm entryId={entryId} />
    </div>
  );
}
