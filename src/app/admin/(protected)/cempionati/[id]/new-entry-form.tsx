"use client";

import { useActionState } from "react";

import { createEntry } from "../actions";

// "+ Pieteikums" on a championship's card: the name only; teams, variants, roster and connections are set on the
// entry's own card, which opens after saving.

const FIELD_CLASS = "mt-1.5 w-full rounded-lg border border-slate-200 px-3 py-2 text-sm text-club-navy outline-none focus:border-club-red";

export function NewEntryForm({ championshipId }: { championshipId: number }) {
  const [state, formAction, pending] = useActionState(createEntry.bind(null, championshipId), undefined);
  return (
    <form action={formAction} className="mt-4 flex flex-wrap items-end gap-3 rounded-xl bg-white p-4 shadow-sm">
      <label className="block min-w-48 flex-1 text-sm font-semibold text-club-navy">
        Jauns pieteikums
        <input type="text" name="name" required placeholder="AFA Olaine" className={FIELD_CLASS} />
      </label>
      <button
        type="submit"
        disabled={pending}
        className="rounded-lg bg-club-red px-4 py-2 text-sm font-semibold text-white transition hover:bg-club-red-dark disabled:opacity-50"
      >
        + Pievienot
      </button>
      {state?.error && <p role="alert" className="w-full text-sm font-semibold text-club-red">{state.error}</p>}
    </form>
  );
}
