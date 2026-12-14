"use client";

import { type FormEvent, type ReactNode, useState, useTransition } from "react";

import { useAdminForm } from "@/components/admin/admin-form";
import { ConfirmDialog } from "@/components/admin/confirm-dialog";
import { useConfirmStep } from "@/components/admin/confirmed-action";
import { DisabledReason } from "@/components/admin/disabled-reason";
import { Busy } from "@/components/admin/spinner";
import type { MergePlan } from "@/lib/admin-directory-write";
import { mergeButtonsDisabled } from "@/lib/merge-buttons";

// "Apvienot ar…" of a directory record (a venue, an opponent): pick the record that stays → "Pārbaudīt" shows what
// moves to it → "Apvienot" moves it and deletes this record. The plan's version goes with the merge, so the server
// refuses when anything changed since the admin looked.

type FormState = { error?: string } | undefined;

const FIELD_CLASS = "mt-1.5 w-full rounded-lg border border-slate-200 px-3 py-2 text-sm text-club-navy outline-none focus:border-club-red";

export function MergeForm({
  recordName, targets, plan, merge, help,
}: {
  recordName: string;
  /** The «?» beside the heading. */
  help?: ReactNode;
  targets: { id: number; name: string }[];
  /** Bound to this record: the plan of merging it into `targetId`. */
  plan: (targetId: number) => Promise<{ ok: MergePlan } | { error: string }>;
  /** Bound to this record: the merge itself. */
  merge: (prevState: FormState, formData: FormData) => Promise<FormState>;
}) {
  const [targetId, setTargetId] = useState("");
  const [shown, setShown] = useState<{ targetId: string; plan: MergePlan } | null>(null);
  const [planError, setPlanError] = useState<string | null>(null);
  const [checking, startCheck] = useTransition();
  const { state, send, pending: merging } = useAdminForm(merge);
  const step = useConfirmStep<{ form: HTMLFormElement; plan: MergePlan; target: string }>(merging, state?.error);
  const target = targets.find((candidate) => String(candidate.id) === targetId);
  const current = shown && shown.targetId === targetId ? shown.plan : null;
  const disabled = mergeButtonsDisabled({ canCheck: Boolean(targetId), canMerge: Boolean(current), checking, merging });

  const check = () => startCheck(async () => {
    setPlanError(null);
    const result = await plan(Number(targetId));
    if ("error" in result) {
      setPlanError(result.error);
      setShown(null);
      return;
    }
    setShown({ targetId, plan: result.ok });
  });

  const ask = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (current && target) step.ask({ form: event.currentTarget, plan: current, target: target.name });
  };
  const planText = (shownPlan: MergePlan, targetName: string) => (
    <>
      Uz „{targetName}” pāries: spēles — {shownPlan.games}, pasākumi — {shownPlan.events}, varianti — {shownPlan.aliases}. „{recordName}” tiks dzēsts.
      {shownPlan.proposals > 0 && ` Fona jautājumi par „${recordName}” tiks aizvērti: ${shownPlan.proposals}.`}
    </>
  );

  if (targets.length === 0) return null;

  return (
    <section aria-labelledby="merge-title" className="mt-10 max-w-md rounded-xl bg-white p-4 shadow-sm">
      <div className="flex items-center gap-1">
        <h2 id="merge-title" className="text-sm font-bold text-club-navy">Apvienot ar…</h2>
        {help}
      </div>
      <p className="mt-1 text-xs text-slate-400">
        Ja „{recordName}” ir tas pats, kas cits ieraksts: viss pāriet uz izvēlēto, šis ieraksts tiek dzēsts, tā nosaukums kļūst par variantu.
      </p>
      <form onSubmit={ask}>
        <label className="mt-3 block text-sm font-semibold text-club-navy">
          Paliek
          <select name="targetId" value={targetId} onChange={(event) => setTargetId(event.target.value)} className={FIELD_CLASS}>
            <option value="">Izvēlies...</option>
            {targets.map((candidate) => <option key={candidate.id} value={candidate.id}>{candidate.name}</option>)}
          </select>
        </label>
        <input type="hidden" name="version" value={current?.version ?? ""} />
        <div className="mt-3 flex flex-wrap items-center gap-3">
          <button
            type="button"
            onClick={check}
            disabled={disabled.check}
            className="rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm font-semibold text-club-navy hover:bg-slate-50 disabled:opacity-50"
          >
            {checking ? <Busy>Pārbaudīt</Busy> : "Pārbaudīt"}
          </button>
          <DisabledReason text={!targetId && "Vispirms izvēlieties, kurš paliek"} />
          <button
            type="submit"
            disabled={disabled.merge}
            className="rounded-lg bg-club-red px-4 py-2 text-sm font-semibold text-white transition hover:bg-club-red-dark disabled:opacity-50"
          >
            {merging ? <Busy>Apvieno...</Busy> : "Apvienot"}
          </button>
          <DisabledReason text={targetId && !current && "Vispirms nospiediet „Pārbaudīt”"} />
        </div>
      </form>
      {current && target && (
        <p role="status" className="mt-3 text-sm text-club-navy">{planText(current, target.name)}</p>
      )}
      {(planError ?? state?.error) && <p role="alert" className="mt-2 text-sm font-semibold text-club-red">{planError ?? state?.error}</p>}
      <ConfirmDialog
        {...step.dialogState}
        title={`Apvienot „${recordName}” ar „${step.asked?.target ?? ""}”?`}
        confirmLabel="Apvienot"
        pendingLabel="Apvieno…"
        irreversible="Atgriezt nevarēs. Vecās vērtības paliek Žurnālā."
        danger
        onConfirm={() => { if (step.asked) send(step.asked.form); }}
      >
        {step.asked && <p>{planText(step.asked.plan, step.asked.target)}</p>}
      </ConfirmDialog>
    </section>
  );
}
