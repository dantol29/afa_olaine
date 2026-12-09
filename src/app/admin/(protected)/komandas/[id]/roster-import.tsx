"use client";

import { useState, useTransition } from "react";

import { PersonQuestion, RowStatusBadge } from "@/components/admin/preview/person-question";
import { formatIsoBirthdate } from "@/lib/birthdate";
import {
  type Answers, changeFor, confirmSuggested, effectiveAnswer, initialAnswers, type PlanRow, resolvePlan, type RosterChange,
  type RosterFields, type RosterPlan, rowStatus,
} from "@/lib/preview/roster-plan";

import { previewRosterImport, saveRosterImport } from "../actions";

// "Importēt sarakstu" on Komandas → Sastāvs: paste a list for this team and season → "Pārbaudīt" shows the plan and
// the "Kas tas ir?" questions → "Saglabāt" once every row is answered. The preview lives only here, in the page:
// the save sends the same text back with the answers, and the server checks everything again.

const FIELD_CLASS = "w-full rounded-lg border border-slate-200 px-3 py-2 text-sm text-club-navy outline-none focus:border-club-red";
const BUTTON_CLASS = "rounded-lg bg-club-red px-4 py-2 text-sm font-semibold text-white transition hover:bg-club-red-dark disabled:opacity-50";
const SECONDARY_BUTTON_CLASS = "rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm font-semibold text-club-navy hover:bg-slate-50 disabled:opacity-50";
const TEXT_ROWS = 8;

type Preview = { text: string; plan: RosterPlan; answers: Answers; staleKeys: Set<string> };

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

export function RosterImport({ teamId, seasonId }: { teamId: number; seasonId: number }) {
  const [open, setOpen] = useState(false);
  const [text, setText] = useState("");
  const [preview, setPreview] = useState<Preview | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  if (!open) {
    return (
      <div>
        <button type="button" onClick={() => setOpen(true)} className={SECONDARY_BUTTON_CLASS}>Importēt sarakstu</button>
        {message && <p role="status" className="mt-2 text-sm font-semibold text-club-navy">{message}</p>}
      </div>
    );
  }

  const check = () => startTransition(async () => {
    setError(null);
    setMessage(null);
    const result = await previewRosterImport(teamId, seasonId, text);
    if ("error" in result) {
      setError(result.error);
      setPreview(null);
      return;
    }
    setPreview({ text, plan: result.ok, answers: initialAnswers(result.ok), staleKeys: new Set() });
  });

  const textChanged = preview !== null && preview.text !== text;
  const resolved = preview && resolvePlan(preview.plan, preview.answers);
  const blocker = textChanged
    ? "Teksts mainīts pēc pārbaudes — pārbaudiet vēlreiz."
    : preview && preview.staleKeys.size > 0
      ? "Novecojušās rindas jāatbild no jauna."
      : resolved && "error" in resolved ? resolved.error : null;

  // An answered row is no longer outdated: the admin has looked at it again.
  const setAnswers = (answers: Answers) => setPreview((current) => current && {
    ...current, answers, staleKeys: new Set([...current.staleKeys].filter((key) => !answers[key])),
  });
  const answer = (row: PlanRow, value: Answers[string]) => preview && setAnswers({ ...preview.answers, [row.key]: value });

  const save = () => startTransition(async () => {
    if (!preview) return;
    setError(null);
    const versions = Object.fromEntries(preview.plan.rows.map((row) => [row.key, row.version]));
    const result = await saveRosterImport(teamId, seasonId, { text: preview.text, answers: preview.answers, versions });
    if ("stale" in result) {
      const { plan, staleKeys } = result.stale;
      const stale = new Set(staleKeys);
      // Answers of rows whose basis changed are dropped; the others are kept for rows still in the plan.
      const kept: Answers = initialAnswers(plan);
      for (const row of plan.rows) if (!stale.has(row.key) && preview.answers[row.key]) kept[row.key] = preview.answers[row.key];
      for (const key of stale) delete kept[key];
      setPreview({ text: preview.text, plan, answers: kept, staleKeys: stale });
      setError("Kopš pārbaudes dati mainījušies: atzīmētās rindas ir novecojušas. Nekas nav saglabāts — atbildiet tām vēlreiz.");
      return;
    }
    if ("error" in result) {
      setError(result.error);
      return;
    }
    const counts = result.ok;
    setMessage(`Saglabāts. Jauni spēlētāji: ${counts.createdPlayers}, pievienoti sastāvam: ${counts.added}, mainīti: ${counts.changed}, bez izmaiņām: ${counts.unchanged}.`);
    setPreview(null);
    setText("");
    setOpen(false);
  });

  const hasSuggestions = preview?.plan.rows.some((row) => row.suggestedId !== null && !preview.answers[row.key]) ?? false;

  return (
    <section aria-labelledby="roster-import-title" className="rounded-xl bg-white p-4 shadow-sm">
      <h2 id="roster-import-title" className="text-sm font-bold text-club-navy">Importēt sarakstu</h2>
      <p className="mt-1 text-xs text-slate-400">
        Katrā rindā viens spēlētājs: vārds, uzvārds, dzimšanas datums (DD.MM.GGGG.), numurs („Nr 7”) un pozīcija — kas zināms.
        Mainās tikai šīs komandas sastāvs šajā sezonā; atrasto spēlētāju kartītes netiek mainītas.
      </p>
      <textarea
        value={text}
        onChange={(event) => setText(event.target.value)}
        rows={TEXT_ROWS}
        aria-label="Saraksts"
        className={`mt-3 font-mono ${FIELD_CLASS}`}
      />
      <div className="mt-3 flex flex-wrap gap-3">
        <button type="button" onClick={check} disabled={pending || !text.trim()} className={BUTTON_CLASS}>Pārbaudīt</button>
        <button type="button" onClick={() => { setOpen(false); setPreview(null); setError(null); }} className={SECONDARY_BUTTON_CLASS}>Atcelt</button>
      </div>

      {preview && (
        <div className="mt-5 flex flex-col gap-3">
          <h3 className="text-sm font-bold text-club-navy">Pārbaude</h3>
          {preview.plan.rows.map((row) => {
            // An outdated row shows only an explicit answer: its fresh automatic pick stays unchecked (marked), so
            // one click confirms it.
            const current = preview.staleKeys.has(row.key) ? preview.answers[row.key] ?? null : effectiveAnswer(row, preview.answers);
            return (
              <div key={row.key} className="rounded-lg border border-slate-200 p-3">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-xs text-slate-400">{row.line.lineNumber}.</span>
                  <span className="font-semibold text-club-navy">{row.line.name}</span>
                  <span className="text-xs text-slate-500">{lineDetails(row)}</span>
                  <span className="ml-auto"><RowStatusBadge status={rowStatus(preview.plan, row, preview.answers, preview.staleKeys)} /></span>
                </div>
                <p className="mt-1 truncate font-mono text-xs text-slate-400" title={row.line.text}>{row.line.text}</p>
                <div className="mt-2">
                  <PersonQuestion row={row} answer={current} onAnswer={(value) => answer(row, value)} />
                </div>
                {changeText(changeFor(preview.plan, row, current)) && (
                  <p className="mt-2 text-xs text-club-navy">{changeText(changeFor(preview.plan, row, current))}</p>
                )}
              </div>
            );
          })}
          <div className="flex flex-wrap items-center gap-3">
            {hasSuggestions && (
              <button type="button" onClick={() => setAnswers(confirmSuggested(preview.plan, preview.answers))} className={SECONDARY_BUTTON_CLASS}>
                Apstiprināt ieteiktos
              </button>
            )}
            <button type="button" onClick={save} disabled={pending || blocker !== null} className={BUTTON_CLASS}>
              {pending ? "Saglabā..." : "Saglabāt"}
            </button>
            {blocker && <span className="text-xs text-slate-500">{blocker}</span>}
          </div>
        </div>
      )}
      {error && <p role="alert" className="mt-3 text-sm font-semibold text-club-red">{error}</p>}
    </section>
  );
}
