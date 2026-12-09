"use client";

import { useActionState, useState } from "react";

import { AdminLink } from "@/components/admin/admin-link";
import { PREVIEW_SECONDARY_BUTTON_CLASS, RosterPreview, savedMessage } from "@/components/admin/preview/roster-preview";
import { RefusableDeleteButton } from "@/components/admin/refusable-delete-button";
import { formatIsoBirthdate } from "@/lib/birthdate";
import { PLAYER_POSITIONS, positionOptions } from "@/lib/player-positions";
import type { ManualRow } from "@/lib/preview/roster-plan";

import { previewEntryRoster, removeEntryRosterRow, saveEntryRoster, saveEntryRosterRow } from "../../actions";

// Pieteikums of an entry: the roster with number and position (one of the four), the marks "viesis" (not in the
// season roster of a linked team) and "bijušais", and three ways to add players. "Ielīmēt tekstu" and "Pievienot
// manuāli" both go through the shared preview, where every "Kas tas ir?" is answered before saving; "Pievienot no
// avota" comes with the background sync.

type RosterRow = {
  id: number;
  number: number | null;
  position: string | null;
  isGuest: boolean;
  isFormer: boolean;
  player: { id: number; name: string; birthdate: string; isVisible: boolean };
};

type Mode = "closed" | "paste" | "manual";

const FIELD_CLASS = "w-full rounded-lg border border-slate-200 px-2 py-1.5 text-sm text-club-navy outline-none focus:border-club-red";
const TEXT_ROWS = 8;
const EMPTY_ROW: ManualRow = { name: "", birthdate: "", number: null, position: null };
const INITIAL_MANUAL_ROWS = 3;

function RowEditor({ row }: { row: RosterRow }) {
  const [state, formAction, pending] = useActionState(saveEntryRosterRow.bind(null, row.id), undefined);
  return (
    <tr className="border-b border-slate-100 last:border-0">
      <td className="p-3 font-semibold text-club-navy">
        <AdminLink href={`/admin/speletaji/${row.player.id}`} className={row.player.isVisible ? "hover:underline" : "text-slate-400 hover:underline"}>
          {row.player.name}
        </AdminLink>
        <span className="ml-2 text-xs font-normal text-slate-400">{formatIsoBirthdate(row.player.birthdate)}</span>
        {row.isGuest && <span className="ml-2 rounded bg-club-gray-light px-1.5 py-0.5 text-xs text-club-navy">viesis</span>}
        {row.isFormer && <span className="ml-2 rounded bg-club-gray-light px-1.5 py-0.5 text-xs text-club-navy">bijušais</span>}
        {!row.player.isVisible && <span className="ml-2 text-xs font-normal text-slate-400">(slēpts)</span>}
      </td>
      <td className="p-3" colSpan={2}>
        <form action={formAction} className="flex flex-wrap items-center gap-2">
          <input type="number" name="number" min={1} step={1} defaultValue={row.number ?? ""} aria-label="Numurs" className={`${FIELD_CLASS} w-20`} />
          <select name="position" defaultValue={row.position ?? ""} aria-label="Pozīcija" className={`${FIELD_CLASS} w-40`}>
            <option value="">—</option>
            {positionOptions(row.position).map((position) => <option key={position} value={position}>{position}</option>)}
          </select>
          <button type="submit" disabled={pending} className="rounded-lg border border-slate-200 px-2 py-1.5 text-xs font-semibold text-club-navy hover:bg-slate-50 disabled:opacity-50">
            Saglabāt
          </button>
          {state?.error && <span role="alert" className="text-xs font-semibold text-club-red">{state.error}</span>}
          {state?.message && <span role="status" className="text-xs text-slate-500">{state.message}</span>}
        </form>
      </td>
      <td className="p-3">
        <RefusableDeleteButton action={removeEntryRosterRow.bind(null, row.id)} confirmMessage={`Izņemt "${row.player.name}" no pieteikuma?`} />
      </td>
    </tr>
  );
}

function ManualRows({ rows, onChange }: { rows: ManualRow[]; onChange: (rows: ManualRow[]) => void }) {
  const update = (index: number, changes: Partial<ManualRow>) => onChange(rows.map((row, at) => (at === index ? { ...row, ...changes } : row)));
  return (
    <div className="mt-3 flex flex-col gap-2">
      {rows.map((row, index) => (
        // Rows have no identity of their own yet; their place is their key.
        <div key={index} className="flex flex-wrap items-center gap-2">
          <span className="w-6 text-xs text-slate-400">{index + 1}.</span>
          <input value={row.name} onChange={(event) => update(index, { name: event.target.value })} placeholder="Vārds Uzvārds" aria-label="Vārds, uzvārds" className={`${FIELD_CLASS} min-w-48 flex-1`} />
          <input value={row.birthdate} onChange={(event) => update(index, { birthdate: event.target.value })} placeholder="DD.MM.GGGG." inputMode="numeric" aria-label="Dzimšanas datums" className={`${FIELD_CLASS} w-32`} />
          <input
            type="number"
            min={1}
            step={1}
            value={row.number ?? ""}
            onChange={(event) => update(index, { number: event.target.value === "" ? null : Number(event.target.value) })}
            placeholder="Nr"
            aria-label="Numurs"
            className={`${FIELD_CLASS} w-20`}
          />
          <select value={row.position ?? ""} onChange={(event) => update(index, { position: event.target.value || null })} aria-label="Pozīcija" className={`${FIELD_CLASS} w-36`}>
            <option value="">—</option>
            {PLAYER_POSITIONS.map((position) => <option key={position} value={position}>{position}</option>)}
          </select>
        </div>
      ))}
      <button type="button" onClick={() => onChange([...rows, EMPTY_ROW])} className="self-start text-sm font-semibold text-club-navy hover:underline">
        + Vēl rinda
      </button>
    </div>
  );
}

export function EntryRosterEditor({ entryId, rows }: { entryId: number; rows: RosterRow[] }) {
  const [mode, setMode] = useState<Mode>("closed");
  const [text, setText] = useState("");
  const [jelgava, setJelgava] = useState(false);
  const [letters, setLetters] = useState(true);
  const [manualRows, setManualRows] = useState<ManualRow[]>(Array.from({ length: INITIAL_MANUAL_ROWS }, () => EMPTY_ROW));
  const [message, setMessage] = useState<string | null>(null);

  const input = mode === "paste"
    ? { kind: "paste" as const, text, options: { positionLetters: letters, firstNumberIsRow: jelgava } }
    : { kind: "manual" as const, rows: manualRows };
  const canCheck = mode === "paste" ? text.trim() !== "" : manualRows.some((row) => row.name.trim() !== "");
  const close = () => setMode("closed");
  const open = (next: Mode) => {
    setMessage(null);
    setMode(next);
  };

  return (
    <div className="flex flex-col gap-6">
      <table className="w-full overflow-hidden rounded-xl bg-white text-left text-sm shadow-sm">
        <thead>
          <tr className="border-b border-slate-200 text-slate-400">
            <th className="p-3 font-semibold">Spēlētājs</th>
            <th className="p-3 font-semibold" colSpan={2}>Numurs un pozīcija</th>
            <th className="p-3" />
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => <RowEditor key={row.id} row={row} />)}
          {rows.length === 0 && (
            <tr>
              <td colSpan={4} className="p-8 text-center text-slate-400">Pieteikumā vēl nav neviena spēlētāja.</td>
            </tr>
          )}
        </tbody>
      </table>
      <p className="-mt-4 text-xs text-slate-400">„Viesis” — spēlētājs nav nevienas saistītās komandas šīs sezonas sastāvā.</p>

      {mode === "closed" && (
        <div className="flex flex-wrap items-center gap-3">
          <button type="button" disabled title="Būs pieejams kopā ar ielādi no avotiem" className={PREVIEW_SECONDARY_BUTTON_CLASS}>Pievienot no avota</button>
          <button type="button" onClick={() => open("paste")} className={PREVIEW_SECONDARY_BUTTON_CLASS}>Ielīmēt tekstu</button>
          <button type="button" onClick={() => open("manual")} className={PREVIEW_SECONDARY_BUTTON_CLASS}>Pievienot manuāli</button>
          {message && <p role="status" className="w-full text-sm font-semibold text-club-navy">{message}</p>}
        </div>
      )}

      {mode !== "closed" && (
        <section aria-labelledby="entry-roster-add" className="rounded-xl bg-white p-4 shadow-sm">
          <h2 id="entry-roster-add" className="text-sm font-bold text-club-navy">{mode === "paste" ? "Ielīmēt tekstu" : "Pievienot manuāli"}</h2>
          {mode === "paste" ? (
            <>
              <p className="mt-1 text-xs text-slate-400">
                Katrā rindā viens spēlētājs: vārds, uzvārds, dzimšanas datums (DD.MM.GGGG.), numurs („Nr 7”) un pozīcija — kas zināms.
              </p>
              <textarea value={text} onChange={(event) => setText(event.target.value)} rows={TEXT_ROWS} aria-label="Saraksts" className={`mt-3 font-mono ${FIELD_CLASS}`} />
              <label className="mt-2 flex items-center gap-2 text-sm text-club-navy">
                <input type="checkbox" checked={letters} onChange={(event) => setLetters(event.target.checked)} />
                Pozīcija ar vienu burtu: V, A, P, U
              </label>
              <label className="mt-1 flex items-center gap-2 text-sm text-club-navy">
                <input type="checkbox" checked={jelgava} onChange={(event) => setJelgava(event.target.checked)} />
                Jelgavas dokuments: pirmais skaitlis rindā ir rindas numurs, nevis spēlētāja numurs
              </label>
            </>
          ) : (
            <ManualRows rows={manualRows} onChange={setManualRows} />
          )}
          <RosterPreview
            inputKey={JSON.stringify(input)}
            canCheck={canCheck}
            check={() => previewEntryRoster(entryId, input)}
            save={(answers, versions) => saveEntryRoster(entryId, { input, answers, versions })}
            onSaved={(counts) => {
              setMessage(savedMessage(counts));
              setText("");
              setManualRows(Array.from({ length: INITIAL_MANUAL_ROWS }, () => EMPTY_ROW));
              close();
            }}
            onCancel={close}
          />
        </section>
      )}
    </div>
  );
}
