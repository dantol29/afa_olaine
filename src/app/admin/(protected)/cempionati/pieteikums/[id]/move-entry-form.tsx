"use client";

import { useActionState } from "react";

import { moveEntry } from "../../actions";

// "Pārcelt uz citu čempionātu": for an entry entered in the wrong championship. An entry with games stays (its games
// were played in this championship), so the form only explains that.

const FIELD_CLASS = "mt-1.5 w-full rounded-lg border border-slate-200 px-3 py-2 text-sm text-club-navy outline-none focus:border-club-red";

export function MoveEntryForm({ entryId, hasGames, choices }: { entryId: number; hasGames: boolean; choices: { id: number; label: string }[] }) {
  const [state, formAction, pending] = useActionState(moveEntry.bind(null, entryId), undefined);

  return (
    <section aria-labelledby="move-entry-title" className="mt-10 max-w-md rounded-xl bg-white p-4 shadow-sm">
      <h2 id="move-entry-title" className="text-sm font-bold text-club-navy">Pārcelt uz citu čempionātu</h2>
      {hasGames ? (
        <p className="mt-1 text-xs text-slate-400">Pieteikumam ir spēles, tāpēc to pārcelt nevar. Citam čempionātam izveidojiet jaunu pieteikumu.</p>
      ) : (
        <form action={formAction}>
          <label className="mt-2 block text-sm font-semibold text-club-navy">
            Čempionāts
            <select name="championshipId" required defaultValue="" className={FIELD_CLASS}>
              <option value="" disabled>Izvēlies...</option>
              {choices.map((choice) => <option key={choice.id} value={choice.id}>{choice.label}</option>)}
            </select>
          </label>
          <button
            type="submit"
            disabled={pending}
            className="mt-3 rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm font-semibold text-club-navy hover:bg-slate-50 disabled:opacity-50"
          >
            Pārcelt
          </button>
        </form>
      )}
      {state?.error && <p role="alert" className="mt-2 text-sm font-semibold text-club-red">{state.error}</p>}
      {state?.message && <p role="status" className="mt-2 text-sm font-semibold text-club-navy">{state.message}</p>}
    </section>
  );
}
