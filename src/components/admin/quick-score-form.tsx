"use client";

import { useActionState } from "react";

// Quick score entry of a played game without a score: two numbers and "Saglabāt". The row disappears from the home
// once saved (the page is read again); a refusal is shown next to the fields.

type ScoreState = { error?: string; message?: string } | undefined;

const NUMBER_CLASS = "w-16 rounded-lg border border-slate-200 bg-white px-2 py-1.5 text-center text-sm text-club-navy outline-none focus:border-club-red";

export function QuickScoreForm({ action }: { action: (prevState: ScoreState, formData: FormData) => Promise<ScoreState> }) {
  const [state, formAction, pending] = useActionState(action, undefined);
  return (
    <form action={formAction} className="flex flex-wrap items-center justify-end gap-2">
      {state?.error && <span role="alert" className="max-w-xs text-left text-xs font-semibold text-club-red">{state.error}</span>}
      <input name="homeScore" type="number" min={0} max={99} required aria-label="Saimnieku vārti" className={NUMBER_CLASS} />
      <span className="text-slate-400">:</span>
      <input name="awayScore" type="number" min={0} max={99} required aria-label="Viesu vārti" className={NUMBER_CLASS} />
      <button type="submit" disabled={pending} className="rounded-lg bg-club-red px-3 py-1.5 text-sm font-semibold text-white hover:bg-club-red-dark disabled:opacity-50">
        Saglabāt
      </button>
    </form>
  );
}
