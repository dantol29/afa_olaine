"use client";

import { Camera, Check } from "lucide-react";
import { type ChangeEvent, type FormEvent, useRef, useState } from "react";

import { useAdminForm } from "@/components/admin/admin-form";
import {
  ADD_BUTTON_CLASS, BULK_BLOCKED_TEXT, CHANGED_ROW_CLASS, type CollectedEditor, DraftFields, DropDraft, RemovedNote, RowError, RowIconActions,
  RowMarks, useCollectedEditor, useEditorKey, useReportChanges,
} from "@/components/admin/collected-editor";
import { PersonPhoto } from "@/components/admin/person-photo";
import { TextLink } from "@/components/admin/text-link";
import { ConfirmDialog } from "@/components/admin/confirm-dialog";
import { useConfirmStep } from "@/components/admin/confirmed-action";
import { DisabledReason } from "@/components/admin/disabled-reason";
import { HelpTip } from "@/components/admin/help-tip";
import { rowField, rowNames } from "@/lib/admin-batch-fields";
import { TABLE_EFFECTS } from "@/lib/admin-site-effects";
import { foldForSearch } from "@/lib/admin-suggestions";
import { formatIsoBirthdate, parseBirthdateIso } from "@/lib/birthdate";
import { downscaleImageInput } from "@/lib/client-image-resize";
import { MIN_SHIRT_NUMBER, type PersonStatus, STATUS_LABELS } from "@/lib/club-labels";
import { positionOptions } from "@/lib/player-positions";
import { versionOf } from "@/lib/preview/version";
import { sharedNumberWarnings } from "@/lib/shirt-numbers";

import { copyRoster, placeTickedPlayers, saveRosterChanges } from "../actions";

import { RosterImport } from "./roster-import";

// Komandas → Sastāvs for one season: a row per player with this team's number, position and photo and "aizgājis";
// adding an existing or a new player; moving ticked players to another team of the season; copying another roster;
// importing a pasted list through the preview.
// Row edits, new players and removals are collected and saved together; moving, copying and importing wait until they
// are saved or dropped, since they reload the roster. An empty number or position shows the profile's value faintly;
// "ņemt no profila" fills it in explicitly (in futsal the admin usually leaves them empty).

type FormState = { error?: string; message?: string } | undefined;

export type RosterRowData = {
  id: number;
  number: number | null;
  position: string | null;
  hasLeft: boolean;
  photoUrl: string | null;
  version: string;
  player: { id: number; name: string; birthdate: string; number: number | null; position: string | null; status: PersonStatus; isVisible: boolean };
};
export type PlayerOption = { id: number; name: string; birthdate: string; status: PersonStatus };
export type TeamChoice = { id: number; label: string; sportId: number; isActive: boolean };
export type SeasonChoice = { id: number; name: string; sportId: number; isCurrent: boolean };
export type Membership = { playerId: number; teamId: number; seasonId: number; hasLeft: boolean };

const FIELD_CLASS = "w-full rounded-lg border border-slate-200 px-3 py-2 text-sm text-club-navy outline-none focus:border-club-red";
const LABEL_CLASS = "block text-xs font-semibold text-club-navy";
const BUTTON_CLASS = "rounded-lg bg-club-red px-4 py-2 text-sm font-semibold text-white transition hover:bg-club-red-dark disabled:opacity-50";
const MOVE_FORM_ID = "roster-move";
// One player is one <tr>: a table row where there is room, else two lines (tick, photo, name, photo button, actions;
// then number, position and "aizgājis").
const ROW_CLASS = "grid grid-cols-[1.25rem_2.5rem_minmax(0,1fr)_auto_auto] items-start gap-x-2 gap-y-1.5 border-b border-slate-100 px-3 py-2 last:border-0 @4xl:table-row";
const CELL_CLASS = "@4xl:table-cell @4xl:px-2 @4xl:py-1.5 @4xl:align-top";
/** Centres a short control on the height of a field, so a row's controls stand on one line. */
const CONTROL_CLASS = "flex min-h-[2.375rem] items-center";
/** Enough to find a player by a few letters; the rest is narrowed by typing. */
const MAX_SHOWN = 12;

/** A refusal; a success is told by the shared notice. */
function Result({ state }: { state: FormState }) {
  return state?.error ? <p role="alert" className="mt-2 text-sm font-semibold text-club-red">{state.error}</p> : null;
}

export function RosterEditor({
  teamId,
  seasonId,
  sportId,
  rows,
  players,
  teams,
  seasons,
  memberships,
}: {
  teamId: number;
  seasonId: number;
  sportId: number;
  rows: RosterRowData[];
  players: PlayerOption[];
  teams: TeamChoice[];
  seasons: SeasonChoice[];
  /** Rows of this season and of every current one, for what «Pievienot» says. */
  memberships: Membership[];
}) {
  const [dirty, setDirty] = useState(false);
  const table = useEditorKey(versionOf(rows.map((row) => [row.id, row.version])));
  // The ticks belong to "Pārcelt", whose button says how many there are; its checkboxes sit in the rows above it.
  const [ticked, setTicked] = useState<ReadonlySet<number>>(new Set());
  const tick = (rowId: number, isTicked: boolean) => setTicked((current) => {
    const next = new Set(current);
    if (isTicked) next.add(rowId);
    else next.delete(rowId);
    return next;
  });

  return (
    <div className="flex flex-col gap-6">
      <RosterTable
        key={table.key}
        teamId={teamId}
        seasonId={seasonId}
        rows={rows}
        players={players}
        ticked={ticked}
        onTick={tick}
        reload={table.reload}
        onDirty={setDirty}
      />

      {rows.length > 0 && (
        <MoveForm
          teamId={teamId}
          seasonId={seasonId}
          selected={rows.filter((row) => ticked.has(row.id))}
          onMoved={() => setTicked(new Set())}
          teams={teams.filter((team) => team.id !== teamId)}
          sportId={sportId}
          seasons={seasons}
          memberships={memberships}
          isBlocked={dirty}
        />
      )}
      <CopyForm teamId={teamId} seasonId={seasonId} teams={teams} seasons={seasons} isBlocked={dirty} />

      <RosterImport teamId={teamId} seasonId={seasonId} isBlocked={dirty} />
    </div>
  );
}

function RosterTable({ teamId, seasonId, rows, players, ticked, onTick, reload, onDirty }: {
  teamId: number;
  seasonId: number;
  rows: RosterRowData[];
  players: PlayerOption[];
  ticked: ReadonlySet<number>;
  onTick: (rowId: number, isTicked: boolean) => void;
  reload: () => void;
  onDirty: (dirty: boolean) => void;
}) {
  const editor = useCollectedEditor({
    formId: "team-roster-save",
    action: saveRosterChanges.bind(null, teamId, seasonId),
    title: "Saglabāt izmaiņas komandas sastāvā?",
    siteEffects: [TABLE_EFFECTS.teamRoster],
    reload,
    uploadsLimited: true,
    // The team's own numbers, of those who have not left; a player being added has none yet.
    warnings: (data) => sharedNumberWarnings(rows
      .filter((row) => !editor.isRemoved(`r${row.id}`) && !data.has(rowField(`r${row.id}`, "hasLeft")))
      .map((row) => ({ name: row.player.name, number: String(data.get(rowField(`r${row.id}`, "number")) ?? "") }))),
  });
  useReportChanges(editor.hasChanges, onDirty);
  // Who will be in the roster after the save; one who left may be added again and comes back.
  const inRoster = new Set([
    ...rows.filter((row) => !row.hasLeft && !editor.isRemoved(`r${row.id}`)).map((row) => row.player.id),
    ...editor.drafts.flatMap((draft) => (draft.values.playerId ? [Number(draft.values.playerId)] : [])),
  ]);

  const names = rowNames(rows.map((row) => ({ id: row.id, name: row.player.name, hint: formatIsoBirthdate(row.player.birthdate) })));

  return (
    <div className="@container flex flex-col gap-3">
      {rows.length > 0 && (
        <p className="-mb-1 flex items-center justify-end gap-1 text-xs text-slate-500">Rindas lauki <HelpTip topic="teamRoster.rowFields" label="Rindas lauki" /></p>
      )}
      {rows.length + editor.drafts.length > 0 && (
        <table className="roster-list block w-full overflow-hidden rounded-xl bg-white text-left text-sm shadow-sm @4xl:table">
          <thead className="hidden @4xl:table-header-group">
            <tr className="border-b border-slate-200 text-slate-400">
              <th className="w-9 py-2 pr-2 pl-3"><span className="sr-only">Atzīmēt (pārcelt vai pievienot)</span></th>
              <th className="w-12 p-2"><span className="sr-only">Foto</span></th>
              <th className="p-2 font-semibold">Spēlētājs</th>
              <th className="w-24 p-2 font-semibold">Nr.</th>
              <th className="w-40 p-2 font-semibold">Pozīcija</th>
              <th className="w-40 p-2 font-semibold">Foto komandā</th>
              <th className="w-20 p-2 text-center font-semibold">Aizgājis</th>
              <th className="w-24 p-2"><span className="sr-only">Darbības</span></th>
            </tr>
          </thead>
          <tbody className="block @4xl:table-row-group">
            {rows.map((row) => <RosterRow key={row.id} name={names.get(row.id)!} row={row} editor={editor} isTicked={ticked.has(row.id)} onTick={(isTicked) => onTick(row.id, isTicked)} />)}
            {editor.drafts.map((draft) => (
              <tr key={draft.key} data-row-label={`+ ${draft.label}`} className={`block border-b border-slate-100 last:border-0 @4xl:table-row ${CHANGED_ROW_CLASS}`}>
                <td colSpan={8} className="block px-3 py-2 @4xl:table-cell">
                  <div className="flex flex-wrap items-center gap-x-3">
                    <span className="font-semibold text-club-navy">+ {draft.label}</span>
                    <span className="min-w-0 flex-1 text-xs text-slate-500">{draft.summary}</span>
                    <DropDraft editor={editor} draft={draft} />
                  </div>
                  <DraftFields editor={editor} draft={draft} />
                  <RowError editor={editor} rowKey={draft.key} />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {rows.length === 0 && editor.drafts.length === 0 && (
        <p className="rounded-xl bg-white p-8 text-center text-sm text-slate-400 shadow-sm">Šajā sezonā sastāvs vēl nav aizpildīts.</p>
      )}
      <AddPlayer editor={editor} players={players} inRoster={inRoster} />
      {editor.saveBar}
      {editor.dialog}
    </div>
  );
}

function RosterRow({ row, name, editor, isTicked, onTick }: { row: RosterRowData; name: string; editor: CollectedEditor; isTicked: boolean; onTick: (isTicked: boolean) => void }) {
  const { player } = row;
  const key = `r${row.id}`;
  const isRemoved = editor.isRemoved(key);
  const numberRef = useRef<HTMLInputElement>(null);
  const positionRef = useRef<HTMLSelectElement>(null);
  const numberHint = row.number === null && player.number !== null ? player.number : null;
  const positionHint = row.position === null && player.position !== null ? player.position : null;
  // The name of the chosen file, for the fields as they are drawn now: "Atsaukt" draws them anew, without a file.
  const fieldsKey = editor.fieldsKey(key);
  const [chosen, setChosen] = useState<{ fieldsKey: string; name: string } | null>(null);
  const chosenName = chosen?.fieldsKey === fieldsKey ? chosen.name : null;
  // Fills only what is empty in the form; nothing is saved until "Saglabāt izmaiņas".
  const takeFromProfile = () => {
    for (const [field, value] of [[numberRef.current, numberHint], [positionRef.current, positionHint]] as const) {
      if (!field || value === null || field.value !== "") continue;
      field.value = String(value);
      field.dispatchEvent(new Event("input", { bubbles: true }));
    }
  };
  // The change is told again once the picture is made smaller, so the size shown is the one that will be sent.
  const preparePhoto = async (event: ChangeEvent<HTMLInputElement>) => {
    const input = event.currentTarget;
    const picked = input.files?.[0]?.name;
    setChosen(picked ? { fieldsKey, name: picked } : null);
    await downscaleImageInput(input);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  };

  return (
    // Keyed by the row's generation: "Atsaukt" draws its fields anew with their saved values.
    <tr
      key={fieldsKey}
      data-row-label={name}
      className={`${ROW_CLASS} ${editor.isChanged(key) ? CHANGED_ROW_CLASS : ""} ${row.hasLeft ? "opacity-60" : ""}`}
    >
      <td className={`col-start-1 row-start-1 ${CELL_CLASS} @4xl:!pl-3`}>
        <label className={CONTROL_CLASS} title="Atzīmēt (pārcelt vai pievienot)">
          <input type="checkbox" name="rowIds" value={row.id} form={MOVE_FORM_ID} checked={isTicked} onChange={(event) => onTick(event.target.checked)} aria-label={`Atzīmēt ${player.name}`} className="size-4" />
        </label>
      </td>
      <td className={`col-start-2 row-start-1 ${CELL_CLASS}`}>
        <PersonPhoto src={row.photoUrl} name={player.name} size="low" />
      </td>
      <td className={`col-start-3 row-start-1 min-w-0 break-words ${CELL_CLASS}`}>
        <TextLink href={`/admin/speletaji/${player.id}`} className={`font-semibold text-club-navy ${isRemoved ? "line-through" : ""}`}>{player.name}</TextLink>
        <span className="block text-xs text-slate-400">
          {formatIsoBirthdate(player.birthdate)}
          {player.status !== "active" && ` · ${STATUS_LABELS[player.status]}`}
          {!player.isVisible && " · slēpts mājaslapā"}
          {row.hasLeft && <span className="font-semibold text-club-red"> · aizgājis</span>}
        </span>
        <RemovedNote editor={editor} rowKey={key} />
        <RowMarks editor={editor} rowKey={key} version={row.version} />
        <RowError editor={editor} rowKey={key} />
      </td>
      <td className={`col-span-2 col-start-1 row-start-2 ${CELL_CLASS}`}>
        <input ref={numberRef} form={editor.formId} disabled={isRemoved} type="number" name={rowField(key, "number")} min={MIN_SHIRT_NUMBER} step={1} defaultValue={row.number ?? ""} placeholder={numberHint === null ? "" : String(numberHint)} aria-label={`Numurs: ${player.name}`} data-change-label="Numurs" className={`${FIELD_CLASS} !px-2 text-center @4xl:!w-20`} />
        {(numberHint !== null || positionHint !== null) && (
          <button type="button" onClick={takeFromProfile} disabled={isRemoved} aria-label={`Ņemt no profila: ${player.name}`} className="mt-1 block text-left text-xs text-club-red underline underline-offset-2 disabled:opacity-40">
            Ņemt no profila
          </button>
        )}
      </td>
      <td className={`col-start-3 row-start-2 min-w-0 ${CELL_CLASS}`}>
        <select ref={positionRef} form={editor.formId} disabled={isRemoved} name={rowField(key, "position")} defaultValue={row.position ?? ""} aria-label={`Pozīcija: ${player.name}`} data-change-label="Pozīcija" className={FIELD_CLASS}>
          <option value="">—</option>
          {[...new Set([...positionOptions(row.position), ...(positionHint === null ? [] : [positionHint])])]
            .map((position) => <option key={position} value={position}>{position}</option>)}
        </select>
        {positionHint !== null && <span className="mt-1 block text-xs text-slate-400">profilā: {positionHint}</span>}
      </td>
      <td className={`col-start-4 row-start-1 ${CELL_CLASS}`}>
        <div className="flex flex-col items-center gap-1 @4xl:items-start @4xl:gap-1">
          <label title={chosenName ?? "Mainīt foto"} className="relative inline-flex h-[2.375rem] min-w-[2.375rem] cursor-pointer items-center justify-center gap-2 rounded-lg border border-slate-200 px-2 text-xs font-semibold text-club-navy hover:border-club-red focus-within:outline-2 focus-within:outline-club-red @4xl:px-3">
            {chosenName ? <Check className="size-4 text-club-red" aria-hidden="true" /> : <Camera className="size-4" aria-hidden="true" />}
            <span className="hidden whitespace-nowrap @4xl:inline">{chosenName ? "Foto izvēlēts" : "Mainīt foto"}</span>
            {/* Over the button and unseen: the browser's own file field cannot be made this small. */}
            <input
              form={editor.formId}
              disabled={isRemoved}
              type="file"
              name={rowField(key, "photo")}
              accept="image/*"
              onChange={preparePhoto}
              aria-label={`Mainīt foto: ${player.name}`}
              data-change-label="Foto šajā komandā"
              className="absolute inset-0 size-full cursor-pointer opacity-0"
            />
          </label>
          {row.photoUrl && (
            <label className="flex items-center gap-1 text-xs whitespace-nowrap text-club-navy" title="Noņemt foto">
              <input form={editor.formId} disabled={isRemoved} type="checkbox" name={rowField(key, "removePhoto")} aria-label={`Noņemt foto: ${player.name}`} data-change-label="Noņemt foto" />
              noņemt
            </label>
          )}
        </div>
      </td>
      <td className={`col-span-2 col-start-4 row-start-2 ${CELL_CLASS}`}>
        <label className={`${CONTROL_CLASS} justify-end gap-1.5 text-xs text-club-navy @4xl:justify-center`}>
          <input form={editor.formId} disabled={isRemoved} type="checkbox" name={rowField(key, "hasLeft")} defaultChecked={row.hasLeft} aria-label={`Aizgājis: ${player.name}`} data-change-label="Aizgājis" className="size-4" />
          <span aria-hidden="true" className="@4xl:hidden">Aizgājis</span>
        </label>
      </td>
      <td className={`col-start-5 row-start-1 ${CELL_CLASS}`}>
        <RowIconActions editor={editor} rowKey={key} label={name} />
      </td>
    </tr>
  );
}

/** Teams to offer: active ones, and inactive ones too when "rādīt visus" is ticked. */
function useTeamChoices(teams: TeamChoice[]) {
  const [showAll, setShowAll] = useState(false);
  const toggle = (
    <label className="flex items-center gap-2 pb-2 text-sm text-club-navy">
      <input type="checkbox" checked={showAll} onChange={(event) => setShowAll(event.target.checked)} />
      Rādīt visus (arī neaktīvās)
    </label>
  );
  return { shown: showAll ? teams : teams.filter((team) => team.isActive), toggle };
}

type PlaceMode = "move" | "add";

const PLACE_MODES = [
  { mode: "move", label: "Pārcelt (šeit kļūs „aizgājis”)", verb: "Pārcelt" },
  { mode: "add", label: "Pievienot (paliek arī šeit)", verb: "Pievienot" },
] as const;

const verbOf = (mode: PlaceMode) => PLACE_MODES.find((candidate) => candidate.mode === mode)!.verb;

function placeLabel(mode: PlaceMode, count: number): string {
  if (count === 0) return verbOf(mode);
  // Latvian: 1, 21, 31… take the singular, 11 does not.
  const isSingular = count % 10 === 1 && count % 100 !== 11;
  return `${verbOf(mode)} ${count} ${isSingular ? "atzīmēto" : "atzīmētos"} ${mode === "add" ? "komandai…" : "uz…"}`;
}

type Asked = {
  form: HTMLFormElement;
  mode: PlaceMode;
  team: string;
  /** The season the players go into, and whether the site shows it; null when their sport has no current one. */
  season: SeasonChoice | null;
  players: { name: string; outcome: string; isShown: boolean }[];
};

const NO_CURRENT_SEASON = "Tam sporta veidam nav pašreizējās sezonas. Vispirms iestatiet to sadaļā Sezonas.";

function MoveForm({ teamId, seasonId, sportId, selected, onMoved, teams, seasons, memberships, isBlocked }: {
  teamId: number; seasonId: number; sportId: number; selected: RosterRowData[]; onMoved: () => void; teams: TeamChoice[];
  seasons: SeasonChoice[]; memberships: Membership[]; isBlocked: boolean;
}) {
  const [mode, setMode] = useState<PlaceMode>("move");
  const { state, send, pending } = useAdminForm(placeTickedPlayers.bind(null, teamId, seasonId), {
    clear: true, onSaved: () => { setMode("move"); onMoved(); },
  });
  // Moving stays within the sport; adding may also go to a team of another one.
  const { shown, toggle } = useTeamChoices(mode === "add" ? teams : teams.filter((team) => team.sportId === sportId));
  const step = useConfirmStep<Asked>(pending, state?.error);
  const thisSeason = seasons.find((season) => season.id === seasonId) ?? null;

  const ask = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const form = event.currentTarget;
    const team = teams.find((candidate) => String(candidate.id) === new FormData(form).get("targetTeamId"));
    if (isBlocked || selected.length === 0 || !team) return;
    const season = team.sportId === sportId ? thisSeason : seasons.find((candidate) => candidate.sportId === team.sportId && candidate.isCurrent) ?? null;
    step.ask({
      form,
      mode,
      team: team.label,
      season,
      players: selected.map((row) => {
        const there = memberships.find((item) => item.playerId === row.player.id && item.teamId === team.id && item.seasonId === season?.id);
        return {
          // Namesakes are told apart by birthdate.
          name: `${row.player.name} (${formatIsoBirthdate(row.player.birthdate)})`,
          outcome: !there ? "tiks pievienots" : there.hasLeft ? "atgriezīsies (bija „aizgājis”)" : "jau ir šajā sastāvā",
          isShown: row.player.isVisible && row.player.status !== "former",
        };
      }),
    });
  };

  const { asked } = step;
  return (
    <section aria-labelledby="roster-move-title" className="rounded-xl bg-white p-4 shadow-sm">
      <div className="flex items-center gap-1">
        <h2 id="roster-move-title" className="text-sm font-bold text-club-navy">Pārcelt vai pievienot atzīmētos</h2>
        <HelpTip topic="teamRoster.move" label="Pārcelt vai pievienot atzīmētos" />
      </div>
      <form id={MOVE_FORM_ID} onSubmit={ask} className="mt-3 flex flex-wrap items-end gap-3">
        <div role="radiogroup" aria-label="Ko darīt ar atzīmētajiem" className="flex w-full flex-wrap gap-x-5 gap-y-1.5">
          {PLACE_MODES.map((option) => (
            <label key={option.mode} className="flex items-center gap-2 text-sm text-club-navy">
              <input type="radio" name="keep" value={option.mode === "add" ? "on" : ""} checked={mode === option.mode} onChange={() => setMode(option.mode)} />
              {option.label}
            </label>
          ))}
        </div>
        <label className={`${LABEL_CLASS} w-56`}>
          Komanda
          <select key={mode} name="targetTeamId" required defaultValue="" className={`mt-1 ${FIELD_CLASS}`}>
            <option value="" disabled>Izvēlies...</option>
            {shown.map((team) => <option key={team.id} value={team.id}>{team.label}{team.isActive ? "" : " (neaktīva)"}</option>)}
          </select>
        </label>
        {toggle}
        <button type="submit" disabled={pending || isBlocked || selected.length === 0} className={BUTTON_CLASS}>{placeLabel(mode, selected.length)}</button>
        <span className="pb-2"><DisabledReason text={isBlocked ? BULK_BLOCKED_TEXT : selected.length === 0 && "Atzīmējiet spēlētājus"} /></span>
      </form>
      <Result state={state} />
      <ConfirmDialog
        {...step.dialogState}
        title={asked?.mode === "add" ? `Pievienot arī komandai „${asked.team}”?` : `Pārcelt uz „${asked?.team ?? ""}”?`}
        confirmLabel={verbOf(asked?.mode ?? "move")}
        blocked={asked && !asked.season ? NO_CURRENT_SEASON : null}
        siteEffects={asked?.mode === "add" ? addEffects(asked) : [TABLE_EFFECTS.teamRoster]}
        onConfirm={() => { if (asked) send(asked.form); }}
      >
        {asked?.mode === "add" ? (
          <>
            <p>Komanda „{asked.team}”, sezona „{asked.season?.name}”. Spēlētāji <strong>paliek arī šajā sastāvā</strong>.</p>
            <p>Jaunā rindā numurs, pozīcija un foto sākas tukši. Kas atgriežas, tam paliek agrākie.</p>
          </>
        ) : (
          <p>Šajā sastāvā viņi kļūs „aizgājis”, bet izvēlētajā komandā parādīsies šajā sezonā ({asked?.players.length}):</p>
        )}
        <ul className="list-disc pl-5">
          {asked?.players.map((player, index) => <li key={index}>{player.name}{asked.mode === "add" ? ` — ${player.outcome}` : ""}</li>)}
        </ul>
      </ConfirmDialog>
    </section>
  );
}

/** What visitors see after «Pievienot». */
function addEffects(asked: Asked): string[] {
  if (!asked.season?.isCurrent) return ["Sezona nav pašreizējā: mājaslapā nekas nemainīsies."];
  return [
    "Apmeklētāji redzēs spēlētājus abu komandu sastāvos. Jaunā rindā — bez numura un pozīcijas (grupā «Spēlētāji»), ar galveno foto; Akadēmijā un Futzālā foto sarakstā nerāda.",
    ...(asked.players.some((player) => !player.isShown) ? ["Slēptus un bijušos spēlētājus sastāvos nerāda."] : []),
  ];
}

const COPY_RULE = "Spēlētāji (bez „aizgājis”) tiek pievienoti šim sastāvam bez numura, pozīcijas un foto; esošās rindas netiek mainītas.";

function CopyForm({ teamId, seasonId, teams, seasons, isBlocked }: {
  teamId: number; seasonId: number; teams: TeamChoice[]; seasons: SeasonChoice[]; isBlocked: boolean;
}) {
  const { state, send, pending } = useAdminForm(copyRoster.bind(null, teamId, seasonId));
  const { shown, toggle } = useTeamChoices(teams.filter((team) => team.id !== teamId));
  const [sourceTeamId, setSourceTeamId] = useState<number | null>(null);
  const sourceSport = teams.find((team) => team.id === sourceTeamId)?.sportId ?? null;
  const sourceSeasons = seasons.filter((season) => season.sportId === sourceSport);
  const step = useConfirmStep<{ form: HTMLFormElement; team: string; season: string }>(pending, state?.error);
  const ask = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const form = event.currentTarget;
    const team = teams.find((candidate) => candidate.id === sourceTeamId);
    const season = sourceSeasons.find((candidate) => String(candidate.id) === new FormData(form).get("sourceSeasonId"));
    if (!isBlocked && team && season) step.ask({ form, team: team.label, season: season.name });
  };

  return (
    <section aria-labelledby="roster-copy-title" className="rounded-xl bg-white p-4 shadow-sm">
      <div className="flex items-center gap-1">
        <h2 id="roster-copy-title" className="text-sm font-bold text-club-navy">Kopēt sastāvu no…</h2>
        <HelpTip topic="teamRoster.copy" label="Kopēt sastāvu" />
      </div>
      <p className="mt-1 text-xs text-slate-400">No citas komandas: {COPY_RULE.charAt(0).toLowerCase() + COPY_RULE.slice(1)}</p>
      <form onSubmit={ask} className="mt-3 flex flex-wrap items-end gap-3">
        <label className={`${LABEL_CLASS} w-56`}>
          Komanda
          <select
            name="sourceTeamId"
            required
            value={sourceTeamId ?? ""}
            onChange={(event) => setSourceTeamId(event.target.value ? Number(event.target.value) : null)}
            className={`mt-1 ${FIELD_CLASS}`}
          >
            <option value="" disabled>Izvēlies...</option>
            {shown.map((team) => <option key={team.id} value={team.id}>{team.label}{team.isActive ? "" : " (neaktīva)"}</option>)}
          </select>
        </label>
        <label className={`${LABEL_CLASS} w-44`}>
          Sezona
          <select
            key={sourceSport ?? "none"}
            name="sourceSeasonId"
            required
            defaultValue={sourceSeasons.find((season) => season.isCurrent)?.id ?? sourceSeasons[0]?.id ?? ""}
            className={`mt-1 ${FIELD_CLASS}`}
          >
            {sourceSeasons.map((season) => (
              <option key={season.id} value={season.id}>{season.name}{season.isCurrent ? " (pašreizējā)" : ""}</option>
            ))}
          </select>
        </label>
        {toggle}
        <button type="submit" disabled={pending || isBlocked || sourceTeamId === null} className={BUTTON_CLASS}>Kopēt</button>
        <span className="pb-2"><DisabledReason text={isBlocked ? BULK_BLOCKED_TEXT : sourceTeamId === null && "Vispirms izvēlieties komandu"} /></span>
      </form>
      <Result state={state} />
      <ConfirmDialog
        {...step.dialogState}
        title="Kopēt sastāvu uz šo sezonu?"
        confirmLabel="Kopēt"
        siteEffects={[TABLE_EFFECTS.teamRoster]}
        onConfirm={() => { if (step.asked) send(step.asked.form); }}
      >
        <p>No komandas „{step.asked?.team}”, sezona {step.asked?.season}.</p>
        <p>{COPY_RULE}</p>
      </ConfirmDialog>
    </section>
  );
}

function AddPlayer({ editor, players, inRoster }: { editor: CollectedEditor; players: PlayerOption[]; inRoster: Set<number> }) {
  const [mode, setMode] = useState<"existing" | "new">("existing");
  return (
    <section aria-labelledby="roster-add-title" className="rounded-xl bg-white p-4 shadow-sm">
      <div className="flex flex-wrap items-center gap-4">
        <h2 id="roster-add-title" className="text-sm font-bold text-club-navy">Pievienot spēlētāju</h2>
        <label className="flex items-center gap-1.5 text-sm text-club-navy">
          <input type="radio" name="addMode" checked={mode === "existing"} onChange={() => setMode("existing")} />
          esošs spēlētājs
        </label>
        <label className="flex items-center gap-1.5 text-sm text-club-navy">
          <input type="radio" name="addMode" checked={mode === "new"} onChange={() => setMode("new")} />
          jauns spēlētājs
        </label>
      </div>
      {mode === "existing" ? <AddExistingPlayer editor={editor} players={players} inRoster={inRoster} /> : <AddNewPlayer editor={editor} />}
    </section>
  );
}

function AddExistingPlayer({ editor, players, inRoster }: { editor: CollectedEditor; players: PlayerOption[]; inRoster: Set<number> }) {
  const [query, setQuery] = useState("");
  const folded = foldForSearch(query.trim());
  const matches = folded ? players.filter((player) => foldForSearch(player.name).includes(folded)).slice(0, MAX_SHOWN) : [];
  const add = (player: PlayerOption) => {
    editor.addDraft({
      kind: "r",
      label: player.name,
      summary: `esošs spēlētājs (${formatIsoBirthdate(player.birthdate)})`,
      values: { playerId: String(player.id) },
    });
    setQuery("");
  };

  return (
    <div className="mt-3">
      <input
        type="search"
        value={query}
        onChange={(event) => setQuery(event.target.value)}
        placeholder="Meklēt spēlētāju pēc vārda…"
        aria-label="Meklēt spēlētāju"
        className={FIELD_CLASS}
      />
      {matches.length > 0 && (
        <ul className="mt-1 overflow-hidden rounded-lg border border-slate-200 bg-white text-sm">
          {matches.map((player) => (
            <li key={player.id}>
              <button
                type="button"
                disabled={inRoster.has(player.id) || editor.pending}
                onClick={() => add(player)}
                className="flex w-full items-center justify-between gap-3 px-3 py-2 text-left text-club-navy hover:bg-club-gray-light disabled:cursor-not-allowed disabled:text-slate-400"
              >
                <span>
                  {player.name} <span className="text-slate-400">({formatIsoBirthdate(player.birthdate)}, {STATUS_LABELS[player.status]})</span>
                </span>
                <span className="text-xs">{inRoster.has(player.id) ? "jau sastāvā" : "+ Pievienot sarakstam"}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
      <p className="mt-1 text-xs text-slate-400">Vienādvārdiešus atšķir pēc dzimšanas datuma.</p>
    </div>
  );
}

function AddNewPlayer({ editor }: { editor: CollectedEditor }) {
  const [error, setError] = useState<string | null>(null);
  const add = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const form = event.currentTarget;
    const data = new FormData(form);
    const text = (name: string) => String(data.get(name) ?? "").trim();
    const [name, birthdate, status] = [text("name"), text("birthdate"), text("status") as PersonStatus];
    if (!name) return setError("Vārds ir obligāts.");
    const parsed = parseBirthdateIso(birthdate);
    if (!parsed.ok) return setError(parsed.error);
    if (editor.drafts.some((draft) => draft.values.name === name && draft.values.birthdate === birthdate)) {
      return setError("Šis spēlētājs jau ir sarakstā.");
    }
    setError(null);
    const isVisible = data.has("isVisible");
    editor.addDraft({
      kind: "r",
      label: name,
      summary: `jauns spēlētājs (${birthdate}), ${STATUS_LABELS[status]}${isVisible ? "" : ", slēpts mājaslapā"}`,
      values: { name, birthdate, status, ...(isVisible && { isVisible: "on" }) },
    });
    form.reset();
  };
  return (
    <form onSubmit={add} noValidate className="mt-3 flex flex-wrap items-end gap-3">
      <label className={`${LABEL_CLASS} min-w-48 flex-1`}>
        Vārds, uzvārds
        <input type="text" name="name" required className={`mt-1 ${FIELD_CLASS}`} />
      </label>
      <label className={`${LABEL_CLASS} w-36`}>
        Dzimšanas datums
        <input type="text" name="birthdate" required inputMode="numeric" placeholder="DD.MM.GGGG." className={`mt-1 ${FIELD_CLASS}`} />
      </label>
      <label className={`${LABEL_CLASS} w-36`}>
        <span className="whitespace-nowrap">Statuss <HelpTip topic="player.status" label="Statuss" /></span>
        <select name="status" defaultValue="active" className={`mt-1 ${FIELD_CLASS}`}>
          {(["active", "former", "external"] as const).map((status) => <option key={status} value={status}>{STATUS_LABELS[status]}</option>)}
        </select>
      </label>
      <label className="flex items-center gap-2 pb-2 text-sm font-semibold text-club-navy">
        <input type="checkbox" name="isVisible" defaultChecked />
        Rādīt mājaslapā
      </label>
      <button type="submit" disabled={editor.pending} className={ADD_BUTTON_CLASS}>+ Pievienot sarakstam</button>
      {error && <p role="alert" className="w-full text-sm font-semibold text-club-red">{error}</p>}
    </form>
  );
}
