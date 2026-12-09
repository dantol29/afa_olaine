"use client";

import { useActionState } from "react";

import { useUnsavedChangesGuard } from "@/components/admin/unsaved-changes";

import { createSeason, updateSeason } from "../../actions";

type Season = { id: number; name: string; sortOrder: number | null };

const FIELD_CLASS = "mt-1.5 w-full rounded-lg border border-slate-200 px-3 py-2 text-sm text-club-navy outline-none focus:border-club-red";

export function SeasonForm(
  props: { mode: "create"; sportId: number; sportName: string } | { mode: "edit"; season: Season; sportName: string },
) {
  const action = props.mode === "create" ? createSeason.bind(null, props.sportId) : updateSeason.bind(null, props.season.id);
  const [state, formAction, pending] = useActionState(action, undefined);
  const unsavedFormRef = useUnsavedChangesGuard(pending, state);
  const season = props.mode === "edit" ? props.season : null;

  return (
    <form ref={unsavedFormRef} action={formAction} className="max-w-md">
      <h1 className="mb-1 text-2xl font-extrabold text-club-navy">
        {props.mode === "create" ? "Jauna sezona" : "Rediģēt sezonu"}
      </h1>
      <p className="mb-6 text-sm text-slate-500">Sporta veids: {props.sportName}</p>

      <label className="block text-sm font-semibold text-club-navy">
        Nosaukums
        <input type="text" name="name" required placeholder="2027" defaultValue={season?.name ?? ""} className={FIELD_CLASS} />
      </label>

      <label className="mt-4 block text-sm font-semibold text-club-navy">
        Secība (nav obligāta)
        <input type="number" name="sortOrder" step={1} defaultValue={season?.sortOrder ?? ""} className={FIELD_CLASS} />
        <span className="mt-1 block text-xs font-normal text-slate-400">
          Lielāks skaitlis — jaunāka sezona. Bez secības sezonas kārtojas pēc nosaukuma.
        </span>
      </label>

      <p className="mt-4 text-xs text-slate-400">Pašreizējo sezonu izvēlas sporta veida kartītē.</p>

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
