"use client";

import { useState } from "react";

import {
  BULK_BLOCKED_TEXT, CANCEL_BLOCKED_TEXT, CHANGED_ROW_CLASS, type CollectedEditor, RemovedNote, RowError, RowIconActions, RowMarks, useCollectedEditor,
  useReportChanges,
} from "@/components/admin/collected-editor";
import { TextLink } from "@/components/admin/text-link";
import { PREVIEW_SECONDARY_BUTTON_CLASS, RosterPreview, savedMessage } from "@/components/admin/preview/roster-preview";
import { DisabledReason } from "@/components/admin/disabled-reason";
import { announceSaved } from "@/components/admin/saved-notice";
import { HelpTip } from "@/components/admin/help-tip";
import { RosterModeButton, RosterView } from "@/components/admin/roster-view";
import { rowField, rowNames } from "@/lib/admin-batch-fields";
import { TABLE_EFFECTS } from "@/lib/admin-site-effects";
import { formatIsoBirthdate } from "@/lib/birthdate";
import { PLAYER_POSITIONS, positionOptions } from "@/lib/player-positions";
import type { ManualRow } from "@/lib/preview/roster-plan";
import { versionOf } from "@/lib/preview/version";

import { previewEntryRoster, saveEntryRoster, saveEntryRosterChanges } from "../../actions";

// Pieteikums of an entry: the roster with number and position (one of the four), the marks "viesis" (not in the
// season roster of a linked team) and "bijušais", and three ways to add players. "Ielīmēt tekstu" and "Pievienot
// manuāli" both go through the shared preview, where every "Kas tas ir?" is answered before saving; "Pievienot no
// avota" comes with the background sync. The tab opens to be read; fields and ways to add are behind «Labot».

type RosterRow = {
  id: number;
  number: number | null;
  position: string | null;
  isGuest: boolean;
  isFormer: boolean;
  player: { id: number; name: string; birthdate: string; isVisible: boolean };
  version: string;
};

type Mode = "closed" | "paste" | "manual";

const FIELD_CLASS = "w-full rounded-lg border border-slate-200 px-2 py-1.5 text-sm text-club-navy outline-none focus:border-club-red";
const TEXT_ROWS = 8;
const EMPTY_ROW: ManualRow = { name: "", birthdate: "", number: null, position: null };
const INITIAL_MANUAL_ROWS = 3;

const GUEST_NOTE = "„Viesis” — spēlētājs nav nevienas saistītās komandas šīs sezonas sastāvā.";

const keyOf = (row: { id: number }) => `r${row.id}`;
// One player is one <tr>: a table row where there is room, else two lines (number, name, actions; then the position).
const ROW_CLASS = "grid grid-cols-[3.5rem_minmax(0,1fr)_5.25rem] items-center gap-x-2 gap-y-1.5 border-b border-slate-100 px-3 py-2 last:border-0 @xl:table-row";
const CELL_CLASS = "@xl:table-cell @xl:px-2 @xl:py-1.5 @xl:align-middle";

/** The roster itself: numbers, positions and removals, collected and saved together. */
function RosterTable({ entryId, rows, onClose, onDirty, cancelBlocked }: {
  entryId: number; rows: RosterRow[]; onClose: () => void; onDirty: (dirty: boolean) => void; cancelBlocked: string | null;
}) {
  const editor = useCollectedEditor({
    formId: "entry-roster-save",
    action: saveEntryRosterChanges.bind(null, entryId),
    title: "Saglabāt izmaiņas pieteikuma sastāvā?",
    siteEffects: [TABLE_EFFECTS.entryRoster],
    reload: onClose,
    cancellable: true,
    cancelBlocked,
  });
  useReportChanges(editor.hasChanges, onDirty);
  const names = rowNames(rows.map((row) => ({ id: row.id, name: row.player.name, hint: formatIsoBirthdate(row.player.birthdate) })));
  return (
    <div className="@container flex flex-col gap-3">
      <RosterModeButton label="Atcelt" onClick={editor.cancel} disabled={editor.pending} blocked={cancelBlocked} />
      <p className="-mb-1 flex items-center justify-end gap-1 text-xs text-slate-500 @xl:hidden">Pieteikuma saraksts <HelpTip topic="entry.rosterTable" label="Pieteikuma saraksts" /></p>
      <table className="block w-full overflow-hidden rounded-xl bg-white text-left text-sm shadow-sm @xl:table">
        <thead className="hidden @xl:table-header-group">
          <tr className="border-b border-slate-200 text-slate-400">
            <th className="w-24 py-2 pr-2 pl-3 font-semibold">Nr.</th>
            <th className="p-2 font-semibold"><span className="whitespace-nowrap">Spēlētājs <HelpTip topic="entry.rosterTable" label="Pieteikuma saraksts" /></span></th>
            <th className="w-48 p-2 font-semibold">Pozīcija</th>
            <th className="w-24 p-2"><span className="sr-only">Darbības</span></th>
          </tr>
        </thead>
        <tbody className="block @xl:table-row-group">
          {rows.map((row) => <Row key={row.id} row={row} name={names.get(row.id)!} editor={editor} />)}
          {rows.length === 0 && (
            <tr className="block @xl:table-row">
              <td colSpan={4} className="block p-8 text-center text-slate-400 @xl:table-cell">Pieteikumā vēl nav neviena spēlētāja.</td>
            </tr>
          )}
        </tbody>
      </table>
      <p className="text-xs text-slate-400">{GUEST_NOTE}</p>
      {rows.length > 0 && editor.saveBar}
      {editor.dialog}
    </div>
  );
}

function Row({ row, name, editor }: { row: RosterRow; name: string; editor: CollectedEditor }) {
  const key = keyOf(row);
  const isRemoved = editor.isRemoved(key);
  const badge = "ml-2 rounded bg-club-gray-light px-1.5 py-0.5 text-xs font-normal text-club-navy";
  return (
    // Keyed by the row's generation: "Atsaukt" draws its fields anew with their saved values.
    <tr key={editor.fieldsKey(key)} data-row-label={name} className={`${ROW_CLASS} ${editor.isChanged(key) ? CHANGED_ROW_CLASS : ""}`}>
      <td className={`col-start-1 row-start-1 ${CELL_CLASS} @xl:!pl-3`}>
        <input form={editor.formId} disabled={isRemoved} type="number" name={rowField(key, "number")} min={1} step={1} defaultValue={row.number ?? ""} aria-label={`Numurs: ${row.player.name}`} data-change-label="Numurs" className={`${FIELD_CLASS} text-center @xl:!w-16`} />
      </td>
      <td className={`col-start-2 row-start-1 min-w-0 font-semibold break-words text-club-navy ${CELL_CLASS}`}>
        <TextLink href={`/admin/speletaji/${row.player.id}`} className={`${row.player.isVisible ? "" : "text-slate-400"} ${isRemoved ? "line-through" : ""}`}>
          {row.player.name}
        </TextLink>
        <span className="block text-xs font-normal whitespace-nowrap text-slate-400 @xl:ml-2 @xl:inline">{formatIsoBirthdate(row.player.birthdate)}</span>
        {row.isGuest && <span className={badge}>viesis</span>}
        {row.isFormer && <span className={badge}>bijušais</span>}
        {!row.player.isVisible && <span className="ml-2 text-xs font-normal text-slate-400">(slēpts)</span>}
        <RemovedNote editor={editor} rowKey={key} />
        <RowMarks editor={editor} rowKey={key} version={row.version} />
        <RowError editor={editor} rowKey={key} />
      </td>
      <td className={`col-start-2 row-start-2 ${CELL_CLASS}`}>
        <select form={editor.formId} disabled={isRemoved} name={rowField(key, "position")} defaultValue={row.position ?? ""} aria-label={`Pozīcija: ${row.player.name}`} data-change-label="Pozīcija" className={FIELD_CLASS}>
          <option value="">—</option>
          {positionOptions(row.position).map((position) => <option key={position} value={position}>{position}</option>)}
        </select>
      </td>
      <td className={`col-start-3 row-start-1 ${CELL_CLASS}`}>
        <RowIconActions editor={editor} rowKey={key} label={name} />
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
  const [editing, setEditing] = useState(false);
  if (editing) return <EntryRosterEditMode entryId={entryId} rows={rows} onClose={() => setEditing(false)} />;
  return (
    <div className="flex flex-col gap-3">
      <RosterView
        help={<HelpTip topic="entry.rosterTable" label="Pieteikuma saraksts" />}
        empty="Pieteikumā vēl nav neviena spēlētāja."
        onEdit={() => setEditing(true)}
        rows={rows.map(({ player, ...row }) => ({
          id: row.id,
          playerId: player.id,
          name: player.name,
          number: row.number,
          position: row.position,
          isDimmed: !player.isVisible,
          details: [formatIsoBirthdate(player.birthdate), row.isGuest && "viesis", row.isFormer && "bijušais", !player.isVisible && "slēpts"].filter(Boolean).join(" · "),
        }))}
      />
      <p className="text-xs text-slate-400">{GUEST_NOTE}</p>
    </div>
  );
}

/** The roster with its fields and the ways to add, from «Labot» until «Atcelt» or a save (`onClose`). */
export function EntryRosterEditMode({ entryId, rows, onClose }: { entryId: number; rows: RosterRow[]; onClose: () => void }) {
  const [mode, setMode] = useState<Mode>("closed");
  const [text, setText] = useState("");
  const [jelgava, setJelgava] = useState(false);
  const [letters, setLetters] = useState(true);
  const [surnameFirst, setSurnameFirst] = useState(false);
  const [manualRows, setManualRows] = useState<ManualRow[]>(Array.from({ length: INITIAL_MANUAL_ROWS }, () => EMPTY_ROW));
  // Saving a pasted or typed list reloads the roster, which would lose edits not yet saved in the table.
  const [dirty, setDirty] = useState(false);
  const blockedReason = dirty ? BULK_BLOCKED_TEXT : null;
  const input = mode === "paste"
    ? { kind: "paste" as const, text, options: { positionLetters: letters, firstNumberIsRow: jelgava, surnameFirst } }
    : { kind: "manual" as const, rows: manualRows };
  const canCheck = mode === "paste" ? text.trim() !== "" : manualRows.some((row) => row.name.trim() !== "");
  const close = () => setMode("closed");
  const open = (next: Mode) => {
    setMode(next);
  };

  return (
    <div className="flex flex-col gap-6">
      {/* Drawn anew when the saved rows change (a pasted or typed list), so no old default stays. */}
      <RosterTable key={versionOf(rows.map((row) => [row.id, row.version]))} entryId={entryId} rows={rows} onClose={onClose} onDirty={setDirty} cancelBlocked={mode === "closed" ? null : CANCEL_BLOCKED_TEXT} />

      {mode === "closed" && (
        <div className="flex flex-wrap items-center gap-3">
          <button type="button" onClick={() => open("paste")} disabled={dirty} className={PREVIEW_SECONDARY_BUTTON_CLASS}>Ielīmēt tekstu</button>
          <span className="inline-flex items-center gap-1">
            <button type="button" onClick={() => open("manual")} disabled={dirty} className={PREVIEW_SECONDARY_BUTTON_CLASS}>Pievienot manuāli</button>
            <HelpTip topic="entry.rosterAdd" label="Pievienot spēlētājus" />
          </span>
          <DisabledReason text={blockedReason} />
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
              <label className="mt-3 flex items-center gap-2 text-sm text-club-navy">
                <input type="checkbox" checked={surnameFirst} onChange={(event) => setSurnameFirst(event.target.checked)} />
                Uzvārds pirmais (samainīt vārdu un uzvārdu)
              </label>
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
              announceSaved(savedMessage(counts));
              setText("");
              setSurnameFirst(false);
              setManualRows(Array.from({ length: INITIAL_MANUAL_ROWS }, () => EMPTY_ROW));
              close();
            }}
            onCancel={close}
            blockedReason={blockedReason}
          />
        </section>
      )}
    </div>
  );
}
