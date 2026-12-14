"use client";

import { type FormEvent, useState } from "react";

import {
  ADD_BUTTON_CLASS, CHANGED_ROW_CLASS, type CollectedEditor, DraftFields, DropDraft, RemovedNote, RowError, RowIconActions, RowMarks,
  useCollectedEditor, useEditorKey,
} from "@/components/admin/collected-editor";
import { CountLabel } from "@/components/admin/count-label";
import { TextLink } from "@/components/admin/text-link";
import { DisabledReason } from "@/components/admin/disabled-reason";
import { HelpTip } from "@/components/admin/help-tip";
import { rowField, rowNames } from "@/lib/admin-batch-fields";
import { TABLE_EFFECTS } from "@/lib/admin-site-effects";
import { foldForSearch } from "@/lib/admin-suggestions";
import { STATUS_LABELS, type PersonStatus } from "@/lib/club-labels";
import { formatIsoBirthdate, parseBirthdateIso } from "@/lib/birthdate";
import { versionOf } from "@/lib/preview/version";
import { sharedNumberWarnings } from "@/lib/shirt-numbers";

import { saveLineupChanges } from "../actions";

// Spēles → Sastāvs: for each of our sides the players of the game, by number. They are ticked from the entry's roster;
// a player outside the entry (a friendly) is any player of the club, or a new hidden one typed in. The shirt number,
// starter / substitute, captain and goalkeeper are the game's own and never change the entry's roster or the player.
// The tab's changes are collected and saved together.

export type LineupRow = {
  id: number;
  playerId: number;
  name: string;
  number: number | null;
  isStarter: boolean | null;
  isCaptain: boolean;
  isGoalkeeper: boolean;
  version: string;
};
type RosterPlayer = { id: number; name: string; number: number | null };
type ClubPlayer = { id: number; name: string; birthdate: string; status: PersonStatus };
type Mode = "roster" | "club" | "new";

const FIELD_CLASS = "w-full rounded-lg border border-slate-200 px-2 py-1.5 text-sm text-club-navy outline-none focus:border-club-red";
const MAX_SHOWN = 30;
// One player is one <tr>: a table row where there is room, else two lines (number, name, actions; then the rest).
const ROW_CLASS = "grid grid-cols-[3.5rem_minmax(0,1fr)_2.75rem_2.75rem] items-center gap-x-2 gap-y-1.5 border-b border-slate-100 px-3 py-2 last:border-0 @xl:table-row";
const CELL_CLASS = "@xl:table-cell @xl:px-2 @xl:py-1.5 @xl:align-middle";
const MODE_LABELS: Record<Mode, string> = { roster: "no pieteikuma sastāva", club: "cits kluba spēlētājs", new: "jauns spēlētājs" };

const starterValue = (value: boolean | null) => (value === null ? "" : value ? "1" : "0");

const starterText = (value: string) => (value === "1" ? "pamatsastāvā" : value === "0" ? "rezervē" : null);

type Side = { side: "home" | "away"; name: string; rows: LineupRow[]; roster: RosterPlayer[] };
type Props = { gameId: number; sides: Side[]; clubPlayers: ClubPlayer[] };

export function LineupEditor(props: Props) {
  const { key, reload } = useEditorKey(versionOf(props.sides.flatMap((side) => side.rows.map((row) => [row.id, row.version]))));
  if (props.sides.length === 0) return <p className="rounded-xl bg-white p-8 text-center text-sm text-slate-400 shadow-sm">Spēlē nav mūsu komandas.</p>;
  return <Editor key={key} {...props} reload={reload} />;
}

function Editor({ gameId, sides, clubPlayers, reload }: Props & { reload: () => void }) {
  const editor = useCollectedEditor({
    formId: "lineup-save",
    action: saveLineupChanges.bind(null, gameId),
    title: "Saglabāt izmaiņas spēles sastāvā?",
    siteEffects: [TABLE_EFFECTS.protocol],
    reload,
    warnings: (data) => sides.flatMap((side) => sharedNumberWarnings([
      ...side.rows.filter((row) => !editor.isRemoved(`l${row.id}`)).map((row) => ({ name: row.name, number: String(data.get(rowField(`l${row.id}`, "number")) ?? "") })),
      ...editor.drafts.filter((draft) => draft.values.side === side.side).map((draft) => ({ name: draft.label, number: draft.values.number })),
    ], side.name)),
  });
  // Who will be in the lineup after the save, on either side: one player cannot be added twice.
  const kept = new Set([
    ...sides.flatMap((side) => side.rows.filter((row) => !editor.isRemoved(`l${row.id}`)).map((row) => row.playerId)),
    ...editor.drafts.flatMap((draft) => (draft.values.playerId ? [Number(draft.values.playerId)] : [])),
  ]);
  const names = rowNames(sides.flatMap((side) => side.rows.map((row) => ({ id: row.id, name: row.name }))));
  return (
    <div className="flex flex-col gap-10">
      {sides.map((side) => {
        const drafts = editor.drafts.filter((draft) => draft.values.side === side.side);
        return (
          <section key={side.side} aria-labelledby={`lineup-${side.side}`} className="@container">
            <div className="mb-3 flex items-center gap-1">
              <h2 id={`lineup-${side.side}`} className="text-lg font-bold text-club-navy"><CountLabel label={side.name} count={side.rows.length} /></h2>
              <HelpTip topic="game.lineupColumns" label="Sastāva lauki" className="@xl:hidden" />
            </div>
            <table className="block w-full overflow-hidden rounded-xl bg-white text-left text-sm shadow-sm @xl:table">
              <thead className="hidden @xl:table-header-group">
                <tr className="border-b border-slate-200 text-slate-400">
                  <th className="w-24 py-2 pr-2 pl-3 font-semibold">Nr.</th>
                  <th className="p-2 font-semibold"><span className="whitespace-nowrap">Spēlētājs <HelpTip topic="game.lineupColumns" label="Sastāva lauki" /></span></th>
                  <th className="w-48 p-2 font-semibold">Sastāvā</th>
                  <th className="w-12 p-2 text-center font-semibold"><abbr title="Kapteinis" className="no-underline">K</abbr></th>
                  <th className="w-12 p-2 text-center font-semibold"><abbr title="Vārtsargs" className="no-underline">V</abbr></th>
                  <th className="w-24 p-2"><span className="sr-only">Darbības</span></th>
                </tr>
              </thead>
              <tbody className="block @xl:table-row-group">
                {side.rows.map((row) => <Row key={row.id} row={row} name={names.get(row.id)!} editor={editor} />)}
                {drafts.map((draft) => (
                  <tr key={draft.key} data-row-label={`+ ${draft.label}`} className={`block border-b border-slate-100 last:border-0 @xl:table-row ${CHANGED_ROW_CLASS}`}>
                    <td colSpan={6} className="block px-3 py-2 text-club-navy @xl:table-cell">
                      <div className="flex flex-wrap items-center gap-x-3">
                        <span className="font-semibold">+ {draft.label}</span>
                        <span className="min-w-0 flex-1 text-xs text-slate-500">{draft.summary}</span>
                        <DropDraft editor={editor} draft={draft} />
                      </div>
                      <DraftFields editor={editor} draft={draft} />
                      <RowError editor={editor} rowKey={draft.key} />
                    </td>
                  </tr>
                ))}
                {side.rows.length === 0 && drafts.length === 0 && (
                  <tr className="block @xl:table-row">
                    <td colSpan={6} className="block p-6 text-center text-slate-400 @xl:table-cell">Spēles sastāvs nav aizpildīts.</td>
                  </tr>
                )}
              </tbody>
            </table>
            <AddPlayer editor={editor} side={side.side} roster={side.roster} inSide={new Set(side.rows.map((row) => row.playerId))} kept={kept} clubPlayers={clubPlayers} />
          </section>
        );
      })}
      {editor.saveBar}
      {editor.dialog}
    </div>
  );
}

function Row({ row, name, editor }: { row: LineupRow; name: string; editor: CollectedEditor }) {
  const key = `l${row.id}`;
  const isRemoved = editor.isRemoved(key);
  return (
    // Keyed by the row's generation: "Atsaukt" draws its fields anew with their saved values.
    <tr key={editor.fieldsKey(key)} data-row-label={name} className={`${ROW_CLASS} ${editor.isChanged(key) ? CHANGED_ROW_CLASS : ""}`}>
      <td className={`col-start-1 row-start-1 ${CELL_CLASS} @xl:!pl-3`}>
        <input form={editor.formId} disabled={isRemoved} type="number" name={rowField(key, "number")} min={1} step={1} defaultValue={row.number ?? ""} aria-label={`Numurs: ${row.name}`} data-change-label="Numurs" className={`${FIELD_CLASS} text-center @xl:!w-16`} />
      </td>
      <td className={`col-start-2 row-start-1 min-w-0 font-semibold break-words text-club-navy ${CELL_CLASS}`}>
        <TextLink href={`/admin/speletaji/${row.playerId}`} className={isRemoved ? "line-through" : undefined}>{row.name}</TextLink>
        <RemovedNote editor={editor} rowKey={key} />
        <RowMarks editor={editor} rowKey={key} version={row.version} />
        <RowError editor={editor} rowKey={key} />
      </td>
      <td className={`col-start-2 row-start-2 ${CELL_CLASS}`}>
        <select form={editor.formId} disabled={isRemoved} name={rowField(key, "isStarter")} defaultValue={starterValue(row.isStarter)} aria-label={`Pamatsastāvā vai rezervē: ${row.name}`} data-change-label="Sastāvā" className={FIELD_CLASS}>
          <option value="">nav norādīts</option>
          <option value="1">pamatsastāvā</option>
          <option value="0">rezervē</option>
        </select>
      </td>
      {([["isCaptain", "K", "Kapteinis", row.isCaptain, "col-start-3"], ["isGoalkeeper", "V", "Vārtsargs", row.isGoalkeeper, "col-start-4"]] as const).map(([field, letter, title, checked, column]) => (
        <td key={field} className={`row-start-2 ${column} ${CELL_CLASS} @xl:text-center`}>
          <label title={title} className="flex items-center justify-center gap-1 text-xs text-club-navy">
            <input form={editor.formId} disabled={isRemoved} type="checkbox" name={rowField(key, field)} defaultChecked={checked} aria-label={`${title}: ${row.name}`} data-change-label={title} className="size-4" />
            <span aria-hidden="true" className="@xl:hidden">{letter}</span>
          </label>
        </td>
      ))}
      <td className={`col-span-2 col-start-3 row-start-1 ${CELL_CLASS}`}>
        <RowIconActions editor={editor} rowKey={key} label={name} />
      </td>
    </tr>
  );
}

function AddPlayer({ editor, side, roster, inSide, kept, clubPlayers }: {
  editor: CollectedEditor;
  side: "home" | "away";
  roster: RosterPlayer[];
  inSide: Set<number>;
  kept: Set<number>;
  clubPlayers: ClubPlayer[];
}) {
  const [mode, setMode] = useState<Mode>("roster");
  const [playerId, setPlayerId] = useState("");
  const [number, setNumber] = useState("");
  const [search, setSearch] = useState("");
  const [error, setError] = useState<string | null>(null);

  const add = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const form = event.currentTarget;
    const data = new FormData(form);
    const text = (name: string) => String(data.get(name) ?? "").trim();
    const newName = text("newName");
    const name = mode === "new" ? newName : (mode === "roster" ? roster : clubPlayers).find((player) => String(player.id) === playerId)?.name;
    if (!name) return setError("Izvēlieties spēlētāju vai ierakstiet jaunā spēlētāja vārdu.");
    const birthdate = mode === "new" ? parseBirthdateIso(text("newBirthdate")) : null;
    if (birthdate && !birthdate.ok) return setError(birthdate.error);
    const isListed = mode === "new"
      ? editor.drafts.some((draft) => draft.values.newName === newName && draft.values.newBirthdate === text("newBirthdate"))
      : kept.has(Number(playerId));
    if (isListed) return setError("Šis spēlētājs jau ir sarakstā.");
    setError(null);
    const approximateDate = mode === "new" && data.has("newApproximateDate");
    const isCaptain = data.has("isCaptain");
    const isGoalkeeper = data.has("isGoalkeeper");
    editor.addDraft({
      kind: "l",
      label: name,
      summary: [
        mode === "new" && `jauns spēlētājs (${text("newBirthdate")}${approximateDate ? ", datums aptuvens" : ""}, slēpts)`, number ? `Nr ${number}` : "bez numura",
        starterText(text("isStarter")), isCaptain && "kapteinis", isGoalkeeper && "vārtsargs",
      ].filter(Boolean).join(", "),
      values: {
        side,
        ...(mode === "new" ? { newName, newBirthdate: text("newBirthdate") } : { playerId }),
        ...(approximateDate && { newApproximateDate: "on" }),
        number,
        isStarter: text("isStarter"),
        ...(isCaptain && { isCaptain: "on" }),
        ...(isGoalkeeper && { isGoalkeeper: "on" }),
      },
    });
    form.reset();
    setPlayerId("");
    setNumber("");
    setSearch("");
  };

  const folded = foldForSearch(search);
  const matches = folded ? clubPlayers.filter((player) => foldForSearch(player.name).includes(folded)).slice(0, MAX_SHOWN) : [];

  function pickRosterPlayer(value: string) {
    setPlayerId(value);
    // The entry's number is only a start: the game's own number is whatever is typed.
    const picked = roster.find((player) => String(player.id) === value);
    if (picked?.number !== null && picked?.number !== undefined) setNumber(String(picked.number));
  }

  return (
    <form onSubmit={add} className="mt-4 rounded-xl bg-white p-4 shadow-sm">
      <h3 className="mb-2 text-sm font-bold text-club-navy">Pievienot <span className="whitespace-nowrap">spēlētāju <HelpTip topic="game.lineupAdd" label="Pievienot spēlētāju" /></span></h3>
      <div className="mb-3 flex flex-wrap gap-4">
        {(Object.keys(MODE_LABELS) as Mode[]).map((option) => (
          <label key={option} className="flex items-center gap-2 text-sm text-club-navy">
            <input type="radio" name={`mode-${side}`} checked={mode === option} onChange={() => { setMode(option); setPlayerId(""); }} />
            {MODE_LABELS[option]}
          </label>
        ))}
      </div>
      {mode === "roster" && (
        <select name="playerId" required value={playerId} onChange={(event) => pickRosterPlayer(event.target.value)} aria-label="Spēlētājs no pieteikuma sastāva" className={FIELD_CLASS}>
          <option value="" disabled>Izvēlies...</option>
          {roster.map((player) => <option key={player.id} value={player.id} disabled={kept.has(player.id)}>{player.name}{player.number === null ? "" : ` (${player.number})`}{kept.has(player.id) && inSide.has(player.id) ? " — jau sastāvā" : ""}</option>)}
        </select>
      )}
      {mode === "club" && (
        <div>
          <input type="search" value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Meklēt pēc vārda…" aria-label="Meklēt kluba spēlētāju" className={FIELD_CLASS} />
          <input type="hidden" name="playerId" value={playerId} />
          <ul className="mt-2 max-h-56 overflow-y-auto rounded-lg border border-slate-200">
            {matches.map((player) => (
              <li key={player.id}>
                <button type="button" disabled={kept.has(player.id)} onClick={() => setPlayerId(String(player.id))} className={`flex w-full items-center justify-between gap-2 px-3 py-1.5 text-left text-sm hover:bg-slate-50 disabled:opacity-40 ${String(player.id) === playerId ? "bg-slate-100 font-semibold" : ""}`}>
                  <span className="text-club-navy">{player.name} <span className="text-slate-400">({formatIsoBirthdate(player.birthdate)}, {STATUS_LABELS[player.status]})</span></span>
                  {kept.has(player.id) && <span className="text-xs">jau sastāvā</span>}
                </button>
              </li>
            ))}
            {folded && matches.length === 0 && <li className="px-3 py-2 text-sm text-slate-400">Neviens nav atrasts.</li>}
          </ul>
          {playerId && <p className="mt-1 text-xs text-slate-500">Izvēlēts: {clubPlayers.find((player) => String(player.id) === playerId)?.name}</p>}
        </div>
      )}
      {mode === "new" && (
        <div className="flex flex-wrap gap-2">
          <input type="text" name="newName" required placeholder="Vārds Uzvārds" aria-label="Jaunā spēlētāja vārds" className={`${FIELD_CLASS} min-w-48 flex-1`} />
          <input type="text" name="newBirthdate" required placeholder="DD.MM.GGGG." inputMode="numeric" aria-label="Dzimšanas datums" className={`${FIELD_CLASS} w-36`} />
          <label className="flex items-center gap-2 text-sm text-club-navy"><input type="checkbox" name="newApproximateDate" /> Datums aptuvens</label>
          <p className="w-full text-xs text-slate-400">Jauns spēlētājs tiek izveidots kā slēpts un „nav no kluba”; vēlāk to var pārlabot sadaļā Spēlētāji.</p>
        </div>
      )}
      <div className="mt-3 flex flex-wrap items-center gap-2">
        <input type="number" name="number" min={1} step={1} value={number} onChange={(event) => setNumber(event.target.value)} placeholder="Nr." aria-label="Numurs spēlē" className={`${FIELD_CLASS} w-20`} />
        <select name="isStarter" defaultValue="" aria-label="Pamatsastāvā vai rezervē" className={`${FIELD_CLASS} w-40`}>
          <option value="">nav norādīts</option>
          <option value="1">pamatsastāvā</option>
          <option value="0">rezervē</option>
        </select>
        <label className="flex items-center gap-1 text-xs text-club-navy"><input type="checkbox" name="isCaptain" /> kapteinis</label>
        <label className="flex items-center gap-1 text-xs text-club-navy"><input type="checkbox" name="isGoalkeeper" /> vārtsargs</label>
        <button type="submit" disabled={editor.pending || (mode === "club" && !playerId)} className={ADD_BUTTON_CLASS}>+ Pievienot sarakstam</button>
        <DisabledReason text={mode === "club" && !playerId && "Vispirms izvēlieties spēlētāju"} />
        {error && <span role="alert" className="text-xs font-semibold text-club-red">{error}</span>}
      </div>
    </form>
  );
}
