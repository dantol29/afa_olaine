"use client";

import { type FormEvent, useState, useTransition } from "react";

import { useAdminForm } from "@/components/admin/admin-form";
import { TableScroll } from "@/components/admin/table-scroll";
import { ConfirmDialog } from "@/components/admin/confirm-dialog";
import { useConfirmStep } from "@/components/admin/confirmed-action";
import { PersonPhoto } from "@/components/admin/person-photo";
import { Busy } from "@/components/admin/spinner";
import { foldForSearch } from "@/lib/admin-suggestions";
import {
  CARD_FIELD_LABELS, CARD_FIELDS, type CardField, keptDateIsApproximate, mergedNoteOf, type NoteChoice, type PlayerMergeConflict,
  type PlayerMergePlan, type Side,
} from "@/lib/admin-merge/player-merge-plan";
import { formatIsoBirthdate } from "@/lib/birthdate";
import { type PersonStatus, STATUS_LABELS } from "@/lib/club-labels";
import { nameKey } from "@/lib/player-import";
import { mergeButtonsDisabled } from "@/lib/merge-buttons";

// "Apvienot spēlētājus": search the duplicate (B) → "Pārbaudīt" shows the plan (both cards, what moves, the conflicts
// to resolve, the warnings) → "Apvienot". The plan's version goes with the merge, so the server refuses when anything
// changed since the admin looked; the choices are checked there against the same plan.

type FormState = { error?: string; plan?: PlayerMergePlan } | undefined;
type Candidate = { id: number; name: string; birthdate: string; status: PersonStatus };

const FIELD_CLASS = "mt-1.5 w-full rounded-lg border border-slate-200 px-3 py-2 text-sm text-club-navy outline-none focus:border-club-red";
const BUTTON_CLASS = "rounded-lg bg-club-red px-4 py-2 text-sm font-semibold text-white transition hover:bg-club-red-dark disabled:opacity-50";
const SECONDARY_BUTTON_CLASS = "rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm font-semibold text-club-navy hover:bg-slate-50 disabled:opacity-50";
const SECTION_CLASS = "mt-6 rounded-xl bg-white p-4 shadow-sm";
const MAX_SHOWN = 12;

const CONFLICT_RESULTS: Record<PlayerMergeConflict["table"], string> = {
  team_rosters: "Paliek izvēlētā rinda; tās tukšo numuru, pozīciju un foto aizpilda no otras, otra tiek dzēsta.",
  entry_rosters: "Paliek izvēlētā rinda; tās tukšo numuru (un pašu ievadītu pozīciju) aizpilda no otras, otra tiek dzēsta.",
  game_lineups: "Paliek izvēlētā protokola rinda bez izmaiņām, otra tiek dzēsta. Avotā joprojām ir divas rindas: kad ielāde spēli nolasīs vēlreiz, rindas, kuras vairs nevar droši piesaistīt, kļūs par jautājumiem „Kas tas ir?”, un protokols tiks nomainīts (rindas gaida atbildi) vai piedāvāts.",
  staff: "Ar spēlētāju paliek saistīts izvēlētais vadības ieraksts; otrs paliek vadībā bez saites (iespējams, vadības dublikāts).",
};

const NOTE_LABELS: Record<NoteChoice, string> = { both: "abas (otrā pievienota)", a: "tikai paliekošā", b: "tikai dzēstā" };

export function PlayerMergeForm({
  kept, candidates, plan, merge,
}: {
  kept: { id: number; name: string };
  candidates: Candidate[];
  /** Bound to the player that stays: the plan of merging `mergedId` into them. */
  plan: (mergedId: number) => Promise<{ ok: PlayerMergePlan } | { error: string }>;
  /** Bound to the player that stays: the merge itself. */
  merge: (prevState: FormState, formData: FormData) => Promise<FormState>;
}) {
  const [query, setQuery] = useState("");
  const [selected, setSelected] = useState<Candidate | null>(null);
  const [shown, setShown] = useState<PlayerMergePlan | null>(null);
  const [planError, setPlanError] = useState<string | null>(null);
  const [checking, startCheck] = useTransition();
  // A refusal of a stale plan brings the fresh one: shown at once, with the choices to make again.
  const { state, send, pending: merging } = useAdminForm(async (prev: FormState, formData: FormData) => {
    const result = await merge(prev, formData);
    if (result?.plan) setShown(result.plan);
    return result;
  });
  const step = useConfirmStep<{ form: HTMLFormElement; plan: PlayerMergePlan }>(merging, state?.error);
  const ask = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (shown) step.ask({ form: event.currentTarget, plan: shown });
  };

  const keptKey = nameKey(kept.name);
  const namesakes = candidates.filter((candidate) => nameKey(candidate.name) === keptKey);
  const folded = foldForSearch(query.trim());
  const matches = folded
    ? candidates.filter((candidate) => foldForSearch(candidate.name).includes(folded) || formatIsoBirthdate(candidate.birthdate).includes(query.trim())).slice(0, MAX_SHOWN)
    : namesakes;

  const pick = (candidate: Candidate | null) => {
    setSelected(candidate);
    setShown(null);
    setPlanError(null);
  };
  const check = () => startCheck(async () => {
    if (!selected) return;
    setPlanError(null);
    const result = await plan(selected.id);
    if ("error" in result) {
      setPlanError(result.error);
      setShown(null);
      return;
    }
    setShown(result.ok);
  });

  return (
    <div className="max-w-4xl">
      <section aria-labelledby="merge-pick" className={SECTION_CLASS}>
        <h2 id="merge-pick" className="text-sm font-bold text-club-navy">Kuru ierakstu pievienot šim spēlētājam?</h2>
        {selected ? (
          <div className="mt-3 flex flex-wrap items-center gap-3">
            <span className="rounded-lg border border-slate-200 px-3 py-2 text-sm text-club-navy">
              {selected.name} <span className="text-slate-400">({formatIsoBirthdate(selected.birthdate)}, {STATUS_LABELS[selected.status]}, #{selected.id})</span>
            </span>
            <button type="button" onClick={() => pick(null)} className="text-xs font-semibold text-club-red hover:underline">Mainīt</button>
            <button type="button" onClick={check} disabled={mergeButtonsDisabled({ canCheck: true, canMerge: false, checking, merging }).check} className={SECONDARY_BUTTON_CLASS}>{checking ? <Busy>Pārbauda...</Busy> : "Pārbaudīt"}</button>
          </div>
        ) : (
          <>
            <input
              type="search"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder="Meklēt pēc vārda vai dzimšanas datuma…"
              aria-label="Meklēt spēlētāju"
              className={FIELD_CLASS}
            />
            {!folded && namesakes.length > 0 && <p className="mt-2 text-xs font-semibold text-slate-500">Tāds pats vārds:</p>}
            {matches.length > 0 && (
              <ul className="mt-1 overflow-hidden rounded-lg border border-slate-200 bg-white text-sm">
                {matches.map((candidate) => (
                  <li key={candidate.id}>
                    <button
                      type="button"
                      onClick={() => pick(candidate)}
                      className="flex w-full items-center justify-between gap-3 px-3 py-2 text-left text-club-navy hover:bg-club-gray-light"
                    >
                      <span>
                        {candidate.name} <span className="text-slate-400">({formatIsoBirthdate(candidate.birthdate)}, {STATUS_LABELS[candidate.status]}, #{candidate.id})</span>
                      </span>
                      {nameKey(candidate.name) === keptKey && <span className="text-xs text-slate-500">tāds pats vārds</span>}
                    </button>
                  </li>
                ))}
              </ul>
            )}
            <p className="mt-1 text-xs text-slate-400">Vienāds vārds vēl nenozīmē vienu cilvēku: vienādvārdiešus atšķir pēc dzimšanas datuma.</p>
          </>
        )}
        {planError && <p role="alert" className="mt-2 text-sm font-semibold text-club-red">{planError}</p>}
      </section>

      {shown && selected && shown.merged.id === selected.id && (
        <PlanForm key={shown.version} plan={shown} submit={ask} checking={checking} merging={merging} error={state?.error} />
      )}
      <ConfirmDialog
        {...step.dialogState}
        title={`Apvienot spēlētāju #${step.asked?.plan.merged.id ?? ""} ar „${kept.name}” (#${kept.id})?`}
        confirmLabel="Apvienot"
        pendingLabel="Apvieno…"
        irreversible="Atgriezt nevarēs. Vecās vērtības paliek Žurnālā."
        // A refusal that brings a fresh plan has rebuilt the choices below: they are made again, not sent again.
        blocked={state?.plan ? step.dialogState.error : null}
        danger
        onConfirm={() => { if (step.asked) send(step.asked.form); }}
      >
        {step.asked && (
          <>
            <p>#{step.asked.plan.merged.id} „{step.asked.plan.merged.name}” tiks dzēsts; viņa profila adrese mājaslapā vedīs uz paliekošā spēlētāja profilu.</p>
            <p>Pāries: {step.asked.plan.moves.filter((move) => move.count > 0).map((move) => `${move.label}: ${move.count}`).join(", ") || "nekas"}.</p>
            {step.asked.plan.conflicts.length > 0 && <p>Konfliktos paliks izvēlētās rindas, otras tiks dzēstas: {step.asked.plan.conflicts.length}.</p>}
          </>
        )}
      </ConfirmDialog>
    </div>
  );
}

function PlanForm({ plan, submit, checking, merging, error }: {
  plan: PlayerMergePlan; submit: (event: FormEvent<HTMLFormElement>) => void; checking: boolean; merging: boolean; error: string | undefined;
}) {
  const [fields, setFields] = useState<Record<CardField, Side>>(plan.defaults);
  const [note, setNote] = useState<NoteChoice>("both");
  const [conflicts, setConflicts] = useState<Record<string, Side>>({});
  const [confirmed, setConfirmed] = useState(false);
  const { kept, merged } = plan;
  const notePreview = previewNote(() => mergedNoteOf(kept, merged, note, keptDateIsApproximate(kept, merged, fields.birthdate)));
  const unanswered = plan.conflicts.filter((conflict) => conflicts[conflict.key] === undefined).length;
  const needsTick = plan.warnings.length > 0 && !confirmed;
  const ready = unanswered === 0 && !needsTick;
  const leftName = fields.name === "b" ? kept.name : merged.name;
  const differs = new Set(plan.fields);

  return (
    <form onSubmit={submit}>
      <input type="hidden" name="mergedId" value={merged.id} />
      <input type="hidden" name="version" value={plan.version} />

      <section aria-labelledby="merge-cards" className={SECTION_CLASS}>
        <h2 id="merge-cards" className="text-sm font-bold text-club-navy">Kartītes</h2>
        <p className="mt-1 text-xs text-slate-400">Pēc noklusējuma paliek šī spēlētāja vērtības; atšķirīgajās rindās var izvēlēties otra ieraksta vērtību.</p>
        <TableScroll>
          <table className="mt-3 w-full text-left text-sm">
            <thead>
              <tr className="border-b border-slate-200 text-slate-400">
                <th className="py-2 pr-3 font-semibold"><span className="sr-only">Lauks</span></th>
                <th className="py-2 pr-3 font-semibold">Paliek: #{kept.id}</th>
                <th className="py-2 font-semibold">Tiks dzēsts: #{merged.id}</th>
              </tr>
            </thead>
            <tbody>
              {CARD_FIELDS.map((field) => (
                <tr key={field} className="border-b border-slate-100 last:border-0">
                  <td className="py-2 pr-3 text-slate-500">{CARD_FIELD_LABELS[field]}</td>
                  {differs.has(field) ? (
                    (["a", "b"] as const).map((side) => (
                      <td key={side} className="py-2 pr-3">
                        <label className="flex items-start gap-2 text-club-navy">
                          <input
                            type="radio"
                            name={`field:${field}`}
                            value={side}
                            checked={fields[field] === side}
                            onChange={() => setFields({ ...fields, [field]: side })}
                            aria-label={`${CARD_FIELD_LABELS[field]}: #${side === "a" ? kept.id : merged.id} — ${field === "photoId" ? (side === "a" ? kept : merged).values[field] === "—" ? "bez foto" : "foto" : (side === "a" ? kept : merged).values[field]}`}
                            className="mt-1"
                          />
                          <FieldValue field={field} value={(side === "a" ? kept : merged).values[field]} />
                        </label>
                      </td>
                    ))
                  ) : (
                    <td colSpan={2} className="py-2 text-slate-500"><FieldValue field={field} value={kept.values[field]} /> <span className="text-xs text-slate-400">(vienādi)</span></td>
                  )}
                </tr>
              ))}
              <tr>
                <td className="py-2 pr-3 align-top text-slate-500">Piezīme (tikai administrācijai)</td>
                <td colSpan={2} className="py-2">
                  <div className="flex flex-wrap gap-4">
                    {(["both", "a", "b"] as const).map((choice) => (
                      <label key={choice} className="flex items-center gap-2 text-club-navy">
                        <input type="radio" name="note" value={choice} checked={note === choice} onChange={() => setNote(choice)} />
                        {NOTE_LABELS[choice]}
                      </label>
                    ))}
                  </div>
                  <p className="mt-1 whitespace-pre-line rounded-lg bg-club-gray-light px-3 py-2 text-xs text-club-navy">{notePreview ?? "(tukša)"}</p>
                  <p className="mt-1 text-xs text-slate-400">„datums aptuvens” piezīmē seko paliekošajam dzimšanas datumam.</p>
                </td>
              </tr>
            </tbody>
          </table>
        </TableScroll>
      </section>

      <section aria-labelledby="merge-moves" className={SECTION_CLASS}>
        <h2 id="merge-moves" className="text-sm font-bold text-club-navy">Pāries uz #{kept.id}</h2>
        <ul className="mt-2 text-sm text-club-navy">
          {plan.moves.map((move) => (
            <li key={move.table}>{move.label}: {move.count}</li>
          ))}
        </ul>
        <p className="mt-2 text-xs text-slate-400">
          Vārds „{leftName}” kļūst par variantu, ja tas atšķiras no paliekošā; avota numuri un citi varianti pāriet, atkārtojumi tiek dzēsti.
          {plan.protocolProposals > 0 && ` Atvērtie priekšlikumi par protokolu (${plan.protocolProposals}) turpmāk norādīs uz #${kept.id}.`}
          {plan.answers > 0 && ` Ielādes atbildes „kas tas ir?”, kas norāda uz #${merged.id} (${plan.answers}), turpmāk norādīs uz #${kept.id}.`}
        </p>
      </section>

      {plan.conflicts.length > 0 && (
        <section aria-labelledby="merge-conflicts" className={SECTION_CLASS}>
          <h2 id="merge-conflicts" className="text-sm font-bold text-club-navy">Konflikti: kuru rindu paturēt?</h2>
          {plan.conflicts.map((conflict) => (
            <fieldset key={conflict.key} className="mt-3 border-t border-slate-100 pt-3">
              <legend className="text-sm font-semibold text-club-navy">{conflict.label}</legend>
              {(["a", "b"] as const).map((side) => (
                <label key={side} className="mt-1 flex items-start gap-2 text-sm text-club-navy">
                  <input
                    type="radio"
                    name={`conflict:${conflict.key}`}
                    value={side}
                    checked={conflicts[conflict.key] === side}
                    onChange={() => setConflicts({ ...conflicts, [conflict.key]: side })}
                    className="mt-1"
                  />
                  <span>
                    #{side === "a" ? kept.id : merged.id}: {conflict[side].text}
                    {conflict.proposals && conflict.proposals[side === "a" ? "b" : "a"] > 0 && (
                      <span className="text-xs text-slate-400"> (aizvērs ielādes jautājumus par otru rindu: {conflict.proposals[side === "a" ? "b" : "a"]})</span>
                    )}
                  </span>
                </label>
              ))}
              <p className="mt-1 text-xs text-slate-400">{CONFLICT_RESULTS[conflict.table]}</p>
            </fieldset>
          ))}
        </section>
      )}

      {plan.warnings.length > 0 && (
        <section aria-labelledby="merge-warnings" className={`${SECTION_CLASS} border border-club-red/30`}>
          <h2 id="merge-warnings" className="text-sm font-bold text-club-red">Varbūt tie ir divi dažādi cilvēki</h2>
          <ul className="mt-2 list-disc pl-5 text-sm text-club-navy">
            {plan.warnings.map((warning) => <li key={warning}>{warning}</li>)}
          </ul>
          <label className="mt-3 flex items-center gap-2 text-sm font-semibold text-club-navy">
            <input type="checkbox" name="confirmed" checked={confirmed} onChange={(event) => setConfirmed(event.target.checked)} />
            Tas ir viens cilvēks
          </label>
        </section>
      )}

      <div className="mt-6 flex flex-wrap items-center gap-3">
        <button type="submit" disabled={mergeButtonsDisabled({ canCheck: true, canMerge: ready, checking, merging }).merge} className={BUTTON_CLASS}>{merging ? <Busy>Apvieno...</Busy> : "Apvienot"}</button>
        <span className="text-xs text-slate-400">
          {ready ? `#${merged.id} tiks dzēsts; viņa profila adrese mājaslapā vedīs uz paliekošā spēlētāja profilu.`
            : [unanswered > 0 && `Izvēlieties rindu konfliktos (atlikuši: ${unanswered}).`, needsTick && "Atzīmējiet „Tas ir viens cilvēks”."].filter(Boolean).join(" ")}
        </span>
      </div>
      {error && <p role="alert" className="mt-2 text-sm font-semibold text-club-red">{error}</p>}
    </form>
  );
}

/** The note rule refuses a note whose date marker it cannot set right; the preview says so instead of breaking. */
function previewNote(build: () => string | null): string | null {
  try {
    return build();
  } catch {
    return "(piezīmi nevar automātiski sagatavot — izvēlieties citu variantu)";
  }
}

function FieldValue({ field, value }: { field: CardField; value: string }) {
  if (field === "photoId" && value.startsWith("/")) {
    return <PersonPhoto src={value} name="" size="row" />;
  }
  return <span>{value}</span>;
}
