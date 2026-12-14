"use client";

import type { FormEvent } from "react";

import { useAdminForm } from "@/components/admin/admin-form";
import { ConfirmDialog } from "@/components/admin/confirm-dialog";
import { useConfirmStep } from "@/components/admin/confirmed-action";
import { HelpTip } from "@/components/admin/help-tip";
import { MainChangeWarning } from "@/components/admin/main-change-warning";
import type { MainChange } from "@/lib/rules/home-championship";

import { moveEntry } from "../../actions";

// "Pārcelt uz citu čempionātu": for an entry entered in the wrong championship. An entry with games stays (its games
// were played in this championship), so the form only explains that.

const FIELD_CLASS = "mt-1.5 w-full rounded-lg border border-slate-200 px-3 py-2 text-sm text-club-navy outline-none focus:border-club-red";

export function MoveEntryForm({ entryId, championshipName, hasGames, choices, mainIfMoved }: {
  entryId: number; championshipName: string; hasGames: boolean; choices: { id: number; label: string }[];
  /** By target championship: the homepage's main championship after the move, where it would change. */
  mainIfMoved: Record<number, MainChange>;
}) {
  const { state, send, pending } = useAdminForm(moveEntry.bind(null, entryId));
  const step = useConfirmStep<{ form: HTMLFormElement; target: string; main: MainChange | null }>(pending, state?.error);
  const ask = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const form = event.currentTarget;
    const chosen = choices.find((choice) => String(choice.id) === new FormData(form).get("championshipId"));
    if (chosen) step.ask({ form, target: chosen.label, main: mainIfMoved[chosen.id] ?? null });
  };

  return (
    <section aria-labelledby="move-entry-title" className="mt-10 max-w-md rounded-xl bg-white p-4 shadow-sm">
      <div className="flex items-center gap-1">
        <h2 id="move-entry-title" className="text-sm font-bold text-club-navy">Pārcelt uz citu čempionātu</h2>
        <HelpTip topic="entry.move" label="Pārcelt uz citu čempionātu" />
      </div>
      {hasGames ? (
        <p className="mt-1 text-xs text-slate-400">Pieteikumam ir spēles, tāpēc to pārcelt nevar. Citam čempionātam izveidojiet jaunu pieteikumu.</p>
      ) : (
        <form onSubmit={ask}>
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
      <ConfirmDialog
        {...step.dialogState}
        title={`Pārcelt pieteikumu uz „${step.asked?.target ?? ""}”?`}
        confirmLabel="Pārcelt"
        changes={step.asked ? [{ label: "Čempionāts", before: championshipName, after: step.asked.target }] : []}
        siteEffects={[`Pieteikums un tā turpmākās spēles būs čempionātā „${step.asked?.target ?? ""}”.`]}
        onConfirm={() => { if (step.asked) send(step.asked.form); }}
      >
        {step.asked?.main && <MainChangeWarning change={step.asked.main} />}
      </ConfirmDialog>
    </section>
  );
}
