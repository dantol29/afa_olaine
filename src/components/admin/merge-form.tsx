"use client";

import { useActionState, useState, useTransition } from "react";

import type { MergePlan } from "@/lib/admin-directory-write";

// "Apvienot ar…" of a directory record (a venue, an opponent): pick the record that stays → "Pārbaudīt" shows what
// moves to it → "Apvienot" moves it and deletes this record. The plan's version goes with the merge, so the server
// refuses when anything changed since the admin looked.

type FormState = { error?: string } | undefined;

const FIELD_CLASS = "mt-1.5 w-full rounded-lg border border-slate-200 px-3 py-2 text-sm text-club-navy outline-none focus:border-club-red";

export function MergeForm({
  recordName, targets, plan, merge,
}: {
  recordName: string;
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
  const [state, formAction, merging] = useActionState(merge, undefined);
  const target = targets.find((candidate) => String(candidate.id) === targetId);
  const current = shown && shown.targetId === targetId ? shown.plan : null;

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

  if (targets.length === 0) return null;

  return (
    <section aria-labelledby="merge-title" className="mt-10 max-w-md rounded-xl bg-white p-4 shadow-sm">
      <h2 id="merge-title" className="text-sm font-bold text-club-navy">Apvienot ar…</h2>
      <p className="mt-1 text-xs text-slate-400">
        Ja „{recordName}” ir tas pats, kas cits ieraksts: viss pāriet uz izvēlēto, šis ieraksts tiek dzēsts, tā nosaukums kļūst par variantu.
      </p>
      <form action={formAction}>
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
            disabled={!targetId || checking}
            className="rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm font-semibold text-club-navy hover:bg-slate-50 disabled:opacity-50"
          >
            Pārbaudīt
          </button>
          <button
            type="submit"
            disabled={!current || merging}
            className="rounded-lg bg-club-red px-4 py-2 text-sm font-semibold text-white transition hover:bg-club-red-dark disabled:opacity-50"
          >
            {merging ? "Apvieno..." : "Apvienot"}
          </button>
        </div>
      </form>
      {current && target && (
        <p role="status" className="mt-3 text-sm text-club-navy">
          Uz „{target.name}” pāries: spēles — {current.games}, notikumi — {current.events}, varianti — {current.aliases}. „{recordName}” tiks dzēsts.
          {current.proposals > 0 && ` Fona jautājumi par „${recordName}” tiks aizvērti: ${current.proposals}.`}
        </p>
      )}
      {(planError ?? state?.error) && <p role="alert" className="mt-2 text-sm font-semibold text-club-red">{planError ?? state?.error}</p>}
    </section>
  );
}
