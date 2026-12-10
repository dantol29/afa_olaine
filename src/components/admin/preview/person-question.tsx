"use client";

import { formatIsoBirthdate } from "@/lib/birthdate";
import { STATUS_LABELS } from "@/lib/club-labels";
import { MAX_SURNAME_CANDIDATES } from "@/lib/preview/person-match";
import {
  type NewPlayerAnswer, NEW_PLAYER_STATUSES, newPlayerAnswer, type PersonAnswer, type PlanRow, ROW_STATUS_LABELS, type RowStatus,
} from "@/lib/preview/roster-plan";
import { cn } from "@/lib/utils";

// Pieces of the shared preview "Pārbaude": the "Kas tas ir?" choice of one row (a player on file, a new player, or
// "neimportēt") and the row's status. Used by every roster typed or pasted by the admin.

const FIELD_CLASS = "w-full rounded-lg border border-slate-200 px-3 py-2 text-sm text-club-navy outline-none focus:border-club-red";
const LABEL_CLASS = "block text-xs font-semibold text-club-navy";

const STATUS_CLASSES: Record<RowStatus, string> = {
  save: "bg-club-gray-light text-club-navy",
  waiting: "bg-club-red/10 text-club-red",
  incomplete: "bg-club-red/10 text-club-red",
  unrecognized: "bg-club-red/10 text-club-red",
  unchanged: "bg-slate-100 text-slate-500",
  skipped: "bg-slate-100 text-slate-500",
  stale: "bg-club-red text-white",
};

export function RowStatusBadge({ status }: { status: RowStatus }) {
  return <span className={cn("rounded-full px-2 py-0.5 text-xs font-semibold", STATUS_CLASSES[status])}>{ROW_STATUS_LABELS[status]}</span>;
}

/** The candidate's marks: what tells namesakes apart and why they are offered. */
function candidateMarks(row: PlanRow, candidate: PlanRow["candidates"][number]): string[] {
  return [
    candidate.inRoster ? "šajā sastāvā" : null,
    candidate.byVariant ? "pēc vārda varianta" : null,
    candidate.approximateDate ? "datums aptuvens" : null,
    candidate.id === row.autoPlayerId ? "atrasts pēc vārda un datuma" : null,
    candidate.id === row.suggestedId ? "iespējams, tas ir viņš" : null,
    candidate.status === "active" ? null : STATUS_LABELS[candidate.status],
  ].filter((mark): mark is string => mark !== null);
}

export function PersonQuestion({
  row, answer, onAnswer,
}: {
  row: PlanRow;
  /** The answer in force (the admin's or the reliable pick); null — not answered yet. */
  answer: PersonAnswer | null;
  onAnswer: (answer: PersonAnswer) => void;
}) {
  const group = `who-${row.key}`;
  const newAnswer: NewPlayerAnswer = answer?.kind === "new" ? answer : newPlayerAnswer(row);
  const setNew = (changes: Partial<NewPlayerAnswer>) => onAnswer({ ...newAnswer, ...changes });

  return (
    <fieldset className="flex flex-col gap-1.5">
      <legend className="mb-1 text-xs font-bold text-club-navy">Kas tas ir?</legend>
      {row.candidates.map((candidate) => (
        <label key={candidate.id} className="flex items-start gap-2 text-sm text-club-navy">
          <input
            type="radio"
            name={group}
            className="mt-1"
            checked={answer?.kind === "player" && answer.playerId === candidate.id}
            onChange={() => onAnswer({ kind: "player", playerId: candidate.id })}
          />
          <span>
            <span className="font-semibold">{candidate.name}</span>{" "}
            <span className="text-slate-500">{formatIsoBirthdate(candidate.birthdate)}</span>
            {candidate.adminNote && <span className="text-slate-500"> · {candidate.adminNote}</span>}
            {candidateMarks(row, candidate).map((mark) => (
              <span key={mark} className="ml-1.5 rounded bg-club-gray-light px-1.5 py-0.5 text-xs text-club-navy">{mark}</span>
            ))}
          </span>
        </label>
      ))}
      {row.candidates.length >= MAX_SURNAME_CANDIDATES && (
        <p className="text-xs text-slate-400">Rādīti pirmie {MAX_SURNAME_CANDIDATES}; ja vajadzīgā nav, ierakstiet sarakstā pilnu vārdu un pārbaudiet vēlreiz.</p>
      )}
      <label className="flex items-center gap-2 text-sm text-club-navy">
        <input type="radio" name={group} checked={answer?.kind === "new"} onChange={() => onAnswer(newAnswer)} />
        jauns spēlētājs
      </label>
      {answer?.kind === "new" && (
        <div className="ml-6 flex flex-wrap items-end gap-3">
          <label className={`${LABEL_CLASS} min-w-48 flex-1`}>
            Vārds, uzvārds
            <input type="text" value={newAnswer.name} onChange={(event) => setNew({ name: event.target.value })} required className={`mt-1 ${FIELD_CLASS}`} />
          </label>
          <label className={`${LABEL_CLASS} w-36`}>
            Dzimšanas datums
            <input
              type="text"
              value={newAnswer.birthdate}
              onChange={(event) => setNew({ birthdate: event.target.value })}
              required
              inputMode="numeric"
              placeholder="DD.MM.GGGG."
              className={`mt-1 ${FIELD_CLASS}`}
            />
          </label>
          <label className={`${LABEL_CLASS} w-36`}>
            Statuss
            <select
              value={newAnswer.status}
              onChange={(event) => setNew({ status: event.target.value as NewPlayerAnswer["status"] })}
              className={`mt-1 ${FIELD_CLASS}`}
            >
              {NEW_PLAYER_STATUSES.map(({ status, label }) => <option key={status} value={status}>{label}</option>)}
            </select>
          </label>
          <label className="flex items-center gap-2 pb-2 text-sm text-club-navy">
            <input type="checkbox" checked={newAnswer.approximateDate} onChange={(event) => setNew({ approximateDate: event.target.checked })} />
            Datums aptuvens
          </label>
          <span className="w-full text-xs text-slate-400">Jauns spēlētājs mājaslapā netiek rādīts, kamēr to neieslēdz spēlētāja kartītē.</span>
        </div>
      )}
      <label className="flex items-center gap-2 text-sm text-club-navy">
        <input type="radio" name={group} checked={answer?.kind === "skip"} onChange={() => onAnswer({ kind: "skip" })} />
        neimportēt
      </label>
    </fieldset>
  );
}
