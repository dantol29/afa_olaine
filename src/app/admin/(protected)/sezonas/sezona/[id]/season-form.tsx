"use client";


import { useConfirmedForm } from "@/components/admin/confirmed-form";
import { SaveButton } from "@/components/admin/save-button";
import { HelpTip } from "@/components/admin/help-tip";

import { siteEffectLines } from "@/lib/admin-site-effects";
import { createSeason, updateSeason } from "../../actions";

type Season = { id: number; name: string; sortOrder: number | null };

const FIELD_CLASS = "mt-1.5 w-full rounded-lg border border-slate-200 px-3 py-2 text-sm text-club-navy outline-none focus:border-club-red";

export function SeasonForm(
  props: { mode: "create"; sportId: number; sportName: string } | { mode: "edit"; season: Season },
) {
  const action = props.mode === "create" ? createSeason.bind(null, props.sportId) : updateSeason.bind(null, props.season.id);
  const season = props.mode === "edit" ? props.season : null;
  const { formRef, onSubmit, saveButton, state, dialog } = useConfirmedForm(action, {
    mode: season ? "edit" : "create",
    title: season ? `Saglabāt sezonu „${season.name}”?` : "Izveidot sezonu?",
    effects: season ? (changes) => siteEffectLines("season", changes) : undefined,
  });

  return (
    <form ref={formRef} onSubmit={onSubmit} className="max-w-md">
      {props.mode === "create" && (
        <>
          <h1 className="mb-1 text-2xl font-extrabold text-club-navy">Jauna sezona</h1>
          <p className="mb-6 text-sm text-slate-500">Sporta veids: {props.sportName}</p>
        </>
      )}

      <label className="block text-sm font-semibold text-club-navy">
        Nosaukums
        <input type="text" name="name" required placeholder="2027" defaultValue={season?.name ?? ""} className={FIELD_CLASS} />
      </label>

      <label className="mt-4 block text-sm font-semibold text-club-navy">
        Secība (nav <span className="whitespace-nowrap">obligāta) <HelpTip topic="season.sortOrder" label="Secība" /></span>
        <input type="number" name="sortOrder" step={1} defaultValue={season?.sortOrder ?? ""} className={FIELD_CLASS} />
        <span className="mt-1 block text-xs font-normal text-slate-400">
          Lielāks skaitlis — jaunāka sezona. {season ? "Bez secības sezonas kārtojas pēc nosaukuma." : "Ja atstāj tukšu, jaunā sezona saņems nākamo skaitli."}
        </span>
      </label>

      <p className="mt-4 text-xs text-slate-400">Pašreizējo sezonu izvēlas sporta veida kartītē.</p>

      {state?.error && <p className="mt-3 text-sm font-semibold text-club-red">{state.error}</p>}

      <SaveButton label={season ? "Saglabāt" : "Izveidot sezonu"} {...saveButton} className="mt-6" />
      {dialog}
    </form>
  );
}
