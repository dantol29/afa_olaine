"use client";

import { useState, useTransition } from "react";

import { ConfirmDialog } from "@/components/admin/confirm-dialog";
import { NO_ANSWER_TEXT, useConfirmStep } from "@/components/admin/confirmed-action";
import { DisabledReason } from "@/components/admin/disabled-reason";
import { PersonQuestion, RowStatusBadge } from "@/components/admin/preview/person-question";
import { HelpTip } from "@/components/admin/help-tip";
import { Busy } from "@/components/admin/spinner";
import { formatIsoBirthdate } from "@/lib/birthdate";
import {
  type Answers, changeFor, confirmSuggested, effectiveAnswer, initialAnswers, type PlanRow, type PreviewSaveCounts,
  type PreviewSaveResult, resolvePlan, type RosterChange, type RosterFields, type RosterPlan, rowStatus, splitSureRows,
} from "@/lib/preview/roster-plan";

// The shared preview "Pārbaude" of a roster typed or pasted by the admin (a team's "Importēt sarakstu", an entry's
// "Ielīmēt tekstu" and "Pievienot manuāli"): "Pārbaudīt" shows the plan and the "Kas tas ir?" questions →
// "Saglabāt" once every row is answered. The preview lives only in the page: the save sends the same input back with
// the answers and the row versions, and the server checks everything again. The caller owns the input fields.

export const PREVIEW_BUTTON_CLASS = "rounded-lg bg-club-red px-4 py-2 text-sm font-semibold text-white transition hover:bg-club-red-dark disabled:opacity-50";
export const PREVIEW_SECONDARY_BUTTON_CLASS = "rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm font-semibold text-club-navy hover:bg-slate-50 disabled:opacity-50";

type Preview = {
  inputKey: string;
  plan: RosterPlan;
  answers: Answers;
  staleKeys: Set<string>;
  /** Rows that came back out of date: they stay open after being answered again. */
  reopened: ReadonlySet<string>;
};

/** "Saglabāts. Jauni spēlētāji: 1, …" after a successful save. */
export function savedMessage(counts: PreviewSaveCounts): string {
  return `Saglabāts. Jauni spēlētāji: ${counts.createdPlayers}, pievienoti sastāvam: ${counts.added}, mainīti: ${counts.changed}, bez izmaiņām: ${counts.unchanged}.`;
}

function fieldsText(fields: RosterFields): string {
  return [fields.number === null ? "bez numura" : `Nr ${fields.number}`, fields.position ?? "bez pozīcijas"].join(", ");
}

function changeText(change: RosterChange | null): string | null {
  if (!change) return null;
  if (change.kind === "add") return `Sastāvā: jauna rinda (${fieldsText(change.after)}).`;
  if (change.kind === "none") return "Jau ir sastāvā, nekas nemainās.";
  const parts: string[] = [];
  if (change.before.number !== change.after.number) parts.push(`numurs ${change.before.number ?? "—"} → ${change.after.number ?? "—"}`);
  if (change.before.position !== change.after.position) parts.push(`pozīcija ${change.before.position ?? "—"} → ${change.after.position ?? "—"}`);
  if (change.before.hasLeft && !change.after.hasLeft) parts.push("atgriežas (noņem „aizgājis”)");
  return `Sastāvā: ${parts.join("; ")}.`;
}

function lineDetails(row: PlanRow): string {
  const { line } = row;
  return [
    line.birthdate && formatIsoBirthdate(line.birthdate),
    line.number === null ? null : `Nr ${line.number}`,
    line.position,
    line.note,
  ].filter(Boolean).join(" · ");
}

/** The rows of a checked input: those that ask something, and the sure ones folded away under one line. */
export function PreviewRows({ plan, answers, staleKeys, reopened, onAnswer }: {
  plan: RosterPlan;
  answers: Answers;
  staleKeys: ReadonlySet<string>;
  reopened: ReadonlySet<string>;
  onAnswer: (row: PlanRow, value: Answers[string]) => void;
}) {
  const { sure, open } = splitSureRows(plan, reopened);
  const card = (row: PlanRow) => {
    // An outdated row shows only an explicit answer: its fresh automatic pick stays unchecked (marked), so
    // one click confirms it.
    const current = staleKeys.has(row.key) ? answers[row.key] ?? null : effectiveAnswer(row, answers);
    const change = changeText(changeFor(plan, row, current));
    return (
      <div key={row.key} className="rounded-lg border border-slate-200 p-3">
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-xs text-slate-400">{row.line.lineNumber}.</span>
          <span className="font-semibold text-club-navy">{row.line.name}</span>
          <span className="text-xs text-slate-500">{lineDetails(row)}</span>
          <span className="ml-auto"><RowStatusBadge status={rowStatus(plan, row, answers, staleKeys)} /></span>
        </div>
        <p className="mt-1 truncate font-mono text-xs text-slate-400" title={row.line.text}>{row.line.text}</p>
        <div className="mt-2">
          <PersonQuestion row={row} answer={current} onAnswer={(value) => onAnswer(row, value)} />
        </div>
        {change && <p className="mt-2 text-xs text-club-navy">{change}</p>}
      </div>
    );
  };
  return (
    <>
      {open.map(card)}
      {sure.length > 0 && (
        <details>
          <summary className="cursor-pointer text-sm font-semibold text-club-navy">Atrasti pēc vārda un datuma: {sure.length}</summary>
          <div className="mt-3 flex flex-col gap-3">{sure.map(card)}</div>
        </details>
      )}
    </>
  );
}

export function RosterPreview({
  inputKey, canCheck, check, save, onSaved, onCancel, siteEffects, blockedReason,
}: {
  /** The current input as one string: an input changed after "Pārbaudīt" must be checked again. */
  inputKey: string;
  canCheck: boolean;
  check: () => Promise<{ ok: RosterPlan } | { error: string }>;
  save: (answers: Answers, versions: Record<string, string>) => Promise<PreviewSaveResult>;
  onSaved: (counts: PreviewSaveCounts) => void;
  onCancel: () => void;
  /** "Ko tas ietekmēs" in the window before saving. */
  siteEffects?: string[];
  /** Why nothing may be saved now, e.g. unsaved edits of the roster the save would reload. */
  blockedReason?: string | null;
}) {
  const [preview, setPreview] = useState<Preview | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();
  const step = useConfirmStep<{ added: number; changed: number; created: number }>(pending, error);

  const runCheck = () => startTransition(async () => {
    setError(null);
    const result = await check();
    if ("error" in result) {
      setError(result.error);
      setPreview(null);
      return;
    }
    setPreview({ inputKey, plan: result.ok, answers: initialAnswers(result.ok), staleKeys: new Set(), reopened: new Set() });
  });

  const inputChanged = preview !== null && preview.inputKey !== inputKey;
  const resolved = preview && resolvePlan(preview.plan, preview.answers);
  const blocker = blockedReason ? blockedReason : inputChanged
    ? "Ievade mainīta pēc pārbaudes — pārbaudiet vēlreiz."
    : preview && preview.staleKeys.size > 0
      ? "Novecojušās rindas jāatbild no jauna."
      : resolved && "error" in resolved ? resolved.error : null;

  // An answered row is no longer outdated: the admin has looked at it again.
  const setAnswers = (answers: Answers) => setPreview((current) => current && {
    ...current, answers, staleKeys: new Set([...current.staleKeys].filter((key) => !answers[key])),
  });
  const answer = (row: PlanRow, value: Answers[string]) => preview && setAnswers({ ...preview.answers, [row.key]: value });

  const runSave = () => startTransition(async () => {
    if (!preview) return;
    setError(null);
    const versions = Object.fromEntries(preview.plan.rows.map((row) => [row.key, row.version]));
    let result: PreviewSaveResult;
    try {
      result = await save(preview.answers, versions);
    } catch {
      setError(NO_ANSWER_TEXT);
      return;
    }
    if ("stale" in result) {
      // The rows to answer again are on the page, so the window gives way to them.
      step.close();
      const { plan, staleKeys } = result.stale;
      const stale = new Set(staleKeys);
      // Answers of rows whose basis changed are dropped; the others are kept for rows still in the plan.
      const kept: Answers = initialAnswers(plan);
      for (const row of plan.rows) if (!stale.has(row.key) && preview.answers[row.key]) kept[row.key] = preview.answers[row.key];
      for (const key of stale) delete kept[key];
      setPreview({ inputKey: preview.inputKey, plan, answers: kept, staleKeys: stale, reopened: new Set([...preview.reopened, ...stale]) });
      setError("Kopš pārbaudes dati mainījušies: atzīmētās rindas ir novecojušas. Nekas nav saglabāts — atbildiet tām vēlreiz.");
      return;
    }
    if ("error" in result) {
      setError(result.error);
      return;
    }
    setPreview(null);
    onSaved(result.ok);
  });

  const askSave = () => {
    if (!resolved || "error" in resolved) return;
    setError(null);
    step.ask({
      added: resolved.ok.filter((row) => row.change.kind === "add").length,
      changed: resolved.ok.filter((row) => row.change.kind === "update").length,
      created: resolved.ok.filter((row) => row.person.kind === "new").length,
    });
  };

  const hasSuggestions = preview?.plan.rows.some((row) => row.suggestedId !== null && !preview.answers[row.key]) ?? false;

  return (
    <div>
      <div className="mt-3 flex flex-wrap gap-3">
        <button type="button" onClick={runCheck} disabled={pending || !canCheck} className={PREVIEW_BUTTON_CLASS}>Pārbaudīt</button>
        <button type="button" onClick={() => { setPreview(null); setError(null); onCancel(); }} className={PREVIEW_SECONDARY_BUTTON_CLASS}>Atcelt</button>
        <span className="self-center"><DisabledReason text={!canCheck && "Vispirms ievadiet vismaz vienu spēlētāju"} /></span>
      </div>

      {preview && (
        <div className="mt-5 flex flex-col gap-3">
          <h3 className="text-sm font-bold text-club-navy"><span className="whitespace-nowrap">Pārbaude <HelpTip topic="preview.roster" label="Pārbaude" /></span></h3>
          <PreviewRows
            plan={preview.plan} answers={preview.answers} staleKeys={preview.staleKeys} reopened={preview.reopened}
            onAnswer={answer}
          />
          <div className="flex flex-wrap items-center gap-3">
            {hasSuggestions && (
              <button type="button" onClick={() => setAnswers(confirmSuggested(preview.plan, preview.answers))} className={PREVIEW_SECONDARY_BUTTON_CLASS}>
                Apstiprināt ieteiktos
              </button>
            )}
            <button type="button" onClick={askSave} disabled={pending || blocker !== null} className={PREVIEW_BUTTON_CLASS}>
              {pending ? <Busy>Saglabā...</Busy> : "Saglabāt"}
            </button>
            {blocker && <span className="whitespace-pre-line text-xs text-slate-500">{blocker}</span>}
          </div>
        </div>
      )}
      {error && <p role="alert" className="mt-3 whitespace-pre-line text-sm font-semibold text-club-red">{error}</p>}
      <ConfirmDialog
        {...step.dialogState}
        title="Saglabāt sarakstu?"
        confirmLabel="Saglabāt"
        siteEffects={siteEffects}
        onConfirm={runSave}
      >
        {step.asked && <p>Pievienos: {step.asked.added}, mainīs: {step.asked.changed}, jauni spēlētāji: {step.asked.created}.</p>}
      </ConfirmDialog>
    </div>
  );
}
