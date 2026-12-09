"use client";

import { useActionState } from "react";

import { RichTextEditor } from "@/components/admin/rich-text-editor";
import { useUnsavedChangesGuard } from "@/components/admin/unsaved-changes";
import { MAX_BODY_LENGTH } from "@/lib/content-limits";

import { createSport, updateSport } from "../../actions";

type Sport = { id: number; key: string; name: string; description: string; mainTeamId: number | null; currentSeasonId: number | null };
type Option = { id: number; name: string };

const FIELD_CLASS = "mt-1.5 w-full rounded-lg border border-slate-200 px-3 py-2 text-sm text-club-navy outline-none focus:border-club-red";

export function SportForm(
  props: { mode: "create"; teamOptions: Option[]; seasonOptions: Option[] }
    | { mode: "edit"; sport: Sport; teamOptions: Option[]; seasonOptions: Option[] },
) {
  const action = props.mode === "create" ? createSport : updateSport.bind(null, props.sport.id);
  const [state, formAction, pending] = useActionState(action, undefined);
  const unsavedFormRef = useUnsavedChangesGuard(pending, state);
  const sport = props.mode === "edit" ? props.sport : null;

  return (
    <form ref={unsavedFormRef} action={formAction} className="max-w-2xl">
      <h1 className="mb-6 text-2xl font-extrabold text-club-navy">
        {props.mode === "create" ? "Jauns sporta veids" : "Rediģēt sporta veidu"}
      </h1>

      {sport ? (
        <p className="text-sm text-slate-500">
          Atslēga: <span className="font-semibold text-club-navy">{sport.key}</span> (pēc izveides nemainās; pēc tās lapas atrod savu sporta veidu)
        </p>
      ) : (
        <label className="block text-sm font-semibold text-club-navy">
          Atslēga
          <input type="text" name="key" required placeholder="futsal" className={FIELD_CLASS} />
          <span className="mt-1 block text-xs font-normal text-slate-400">Mazie latīņu burti; pēc izveides mainīt nevar.</span>
        </label>
      )}

      <label className="mt-4 block text-sm font-semibold text-club-navy">
        Nosaukums
        <input type="text" name="name" required placeholder="Futzāls" defaultValue={sport?.name ?? ""} className={FIELD_CLASS} />
      </label>

      <label className="mt-4 block text-sm font-semibold text-club-navy">
        Pamatkomanda (nav obligāta)
        <select name="mainTeamId" defaultValue={sport?.mainTeamId ?? ""} className={FIELD_CLASS}>
          <option value="">—</option>
          {props.teamOptions.map((team) => <option key={team.id} value={team.id}>{team.name}</option>)}
        </select>
        <span className="mt-1 block text-xs font-normal text-slate-400">Tikai šī sporta veida aktīvās komandas.</span>
      </label>

      <label className="mt-4 block text-sm font-semibold text-club-navy">
        Pašreizējā sezona (nav obligāta)
        <select name="currentSeasonId" defaultValue={sport?.currentSeasonId ?? ""} className={FIELD_CLASS}>
          <option value="">—</option>
          {props.seasonOptions.map((season) => <option key={season.id} value={season.id}>{season.name}</option>)}
        </select>
        <span className="mt-1 block text-xs font-normal text-slate-400">Mājaslapa rāda šīs sezonas sastāvus.</span>
      </label>

      <div className="mt-4 text-sm font-semibold text-club-navy">
        Sadaļas apraksts (nav obligāts)
        <RichTextEditor name="description" label="Sadaļas apraksts" defaultValue={sport?.description ?? ""} enableTables maxLength={MAX_BODY_LENGTH} />
        <span className="mt-1 block text-xs font-normal text-slate-400">Tukšs apraksts — lapā apraksta bloka nav.</span>
      </div>

      {state?.error && <p className="mt-3 text-sm font-semibold text-club-red">{state.error}</p>}

      <button
        type="submit"
        disabled={pending}
        className="mt-6 rounded-lg bg-club-red px-4 py-2 text-sm font-semibold text-white transition hover:bg-club-red-dark disabled:opacity-50"
      >
        {pending ? "Saglabā..." : "Saglabāt"}
      </button>
    </form>
  );
}
