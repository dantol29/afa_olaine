"use client";

import { useConfirmedForm } from "@/components/admin/confirmed-form";
import { SaveButton } from "@/components/admin/save-button";
import { QUICK_SCORE_EFFECTS } from "@/lib/admin-site-effects";

// Quick score entry of a played game without a score: two numbers and "Saglabāt". The row disappears from the home
// once saved (the page is read again); a refusal is shown next to the fields.

type ScoreState = { error?: string; message?: string } | undefined;

const NUMBER_CLASS = "w-16 rounded-lg border border-slate-200 bg-white px-2 py-1.5 text-center text-sm text-club-navy outline-none focus:border-club-red";

export function QuickScoreForm({ action, game }: { action: (prevState: ScoreState, formData: FormData) => Promise<ScoreState>; game: string }) {
  const { formRef, onSubmit, saveButton, state, dialog } = useConfirmedForm(action, {
    // As for a new record: the button stays active, the empty fields say what is missing.
    mode: "create",
    title: `Saglabāt rezultātu: ${game}?`,
    confirmLabel: "Saglabāt",
    lines: (changes) => [{ label: "Rezultāts", before: "—", after: changes.map((change) => change.after).join(" : ") }],
    effects: () => QUICK_SCORE_EFFECTS,
  });
  return (
    <form ref={formRef} onSubmit={onSubmit} className="flex flex-wrap items-center justify-end gap-2">
      {state?.error && <span role="alert" className="max-w-xs text-left text-xs font-semibold text-club-red">{state.error}</span>}
      <input name="homeScore" type="number" min={0} max={99} required aria-label="Saimnieku vārti" className={NUMBER_CLASS} />
      <span className="text-slate-400">:</span>
      <input name="awayScore" type="number" min={0} max={99} required aria-label="Viesu vārti" className={NUMBER_CLASS} />
      <SaveButton label="Saglabāt" {...saveButton} buttonClassName="px-3 py-1.5" />
      {dialog}
    </form>
  );
}
