"use client";

import { ArrowDown, ArrowUp } from "lucide-react";
import { type FormEvent, useState } from "react";

import {
  ADD_BUTTON_CLASS, CHANGED_ROW_CLASS, type CollectedEditor, DraftFields, DropDraft, RowActions, RowError, RowMarks, useCollectedEditor,
  useEditorKey,
} from "@/components/admin/collected-editor";
import type { ReactNode } from "react";
import { HelpTip } from "@/components/admin/help-tip";
import { TableScroll } from "@/components/admin/table-scroll";
import type { HelpKey } from "@/lib/admin-help-texts";
import { type Draft, draftField, movedKeys, orderVersion, rowField, shownOrder } from "@/lib/admin-batch-fields";
import { TABLE_EFFECTS } from "@/lib/admin-site-effects";
import { versionOf } from "@/lib/preview/version";
import { defaultEventSide, EVENT_KIND_LABELS, eventPeople, type EventSide, keepsStoredPlayer } from "@/lib/protocol-form";

import { saveProtocolChanges } from "../actions";

// Spēles → Protokols: the lines of the protocol in their order, each editable, and a form for a new one. The author
// is picked from this game's lineup and the entries' rosters (so a player outside the entry, once put into the
// lineup, is picked here too) or typed as text (an opponent, or one of ours not yet known). Order is by the arrows.
// Edits, new lines, deletions and moves are collected and saved together.

export type ProtocolEvent = {
  id: number;
  kind: string;
  side: "home" | "away";
  playerId: number | null;
  playerName: string | null;
  secondPlayerId: number | null;
  secondPlayerName: string | null;
  minute: number | null;
  addedMinutes: number | null;
  second: number | null;
  sequence: number | null;
  version: string;
};
type PlayerOption = { id: number; name: string };
type SideInfo = { name: string; isOurs: boolean };
type Options = { lineupPlayers: PlayerOption[]; rosterPlayers: PlayerOption[]; otherPlayers: PlayerOption[] };
type Sides = Record<EventSide, SideInfo>;
type Props = Options & { gameId: number; home: SideInfo; away: SideInfo; events: ProtocolEvent[] };

const SECOND_LABELS: Record<string, string> = { goal: "Piespēle", penalty_goal: "Piespēle", penalty_goal_10m: "Piespēle", substitution: "Nomainītais (izgāja)" };

const FIELD_CLASS = "w-full rounded-lg border border-slate-200 px-2 py-1.5 text-sm text-club-navy outline-none focus:border-club-red";
const ARROW_CLASS = "flex h-8 w-8 items-center justify-center rounded-lg text-club-navy hover:bg-club-gray-light disabled:opacity-30";
const SEQUENCE_FIELD = "sequence";

function timeText(event: Pick<ProtocolEvent, "minute" | "addedMinutes" | "second">): string {
  if (event.minute === null) return "—";
  const added = event.addedMinutes ? `+${event.addedMinutes}` : "";
  const seconds = event.second === null ? "" : `:${String(event.second).padStart(2, "0")}`;
  return `${event.minute}${added}${seconds}'`;
}

export function ProtocolEditor(props: Props) {
  const { key, reload } = useEditorKey(versionOf(props.events.map((event) => [event.id, event.version])));
  return <Editor key={key} {...props} reload={reload} />;
}

function Editor({ gameId, home, away, events, lineupPlayers, rosterPlayers, otherPlayers, reload }: Props & { reload: () => void }) {
  const sides = { home, away };
  const options = { lineupPlayers, rosterPlayers, otherPlayers };
  const nameOf = (id: number | null, text: string | null) =>
    id === null ? text : [...lineupPlayers, ...rosterPlayers, ...otherPlayers].find((player) => player.id === id)?.name ?? `Spēlētājs ${id}`;

  const [moved, setMoved] = useState<string[] | null>(null);
  const editor = useCollectedEditor({
    formId: "protocol-save",
    action: saveProtocolChanges.bind(null, gameId),
    title: "Saglabāt izmaiņas protokolā?",
    siteEffects: [TABLE_EFFECTS.protocol],
    reload,
    order: { field: SEQUENCE_FIELD, changed: moved !== null, version: orderVersion(events.map((event) => ({ id: event.id, place: event.sequence }))) },
  });

  const natural = [...events.map((event) => `e${event.id}`), ...editor.drafts.map((draft) => draft.key)];
  const order = shownOrder(moved, natural);
  const isReordered = order.join() !== natural.join();
  const move = (key: string, direction: "up" | "down") => {
    const next = movedKeys(order, key, direction);
    setMoved(next.join() === natural.join() ? null : next);
  };
  // One line's place cannot be taken back alone, so "Atsaukt" after a move puts the whole order back.
  const rowEditor = { ...editor, undoRow: (key: string) => { editor.undoRow(key); setMoved(null); } };

  const arrows = (key: string, index: number) => (
    <>
      <button type="button" aria-label="Pārvietot augšup" title="Augšup" disabled={index === 0 || editor.pending} onClick={() => move(key, "up")} className={ARROW_CLASS}>
        <ArrowUp className="h-4 w-4" />
      </button>
      <button type="button" aria-label="Pārvietot lejup" title="Lejup" disabled={index === order.length - 1 || editor.pending} onClick={() => move(key, "down")} className={ARROW_CLASS}>
        <ArrowDown className="h-4 w-4" />
      </button>
    </>
  );

  return (
    <div className="flex flex-col gap-6">
      <TableScroll size="wide">
        <table className="w-full overflow-hidden rounded-xl bg-white text-left text-sm shadow-sm">
          <thead>
            <tr className="border-b border-slate-200 text-slate-400">
              <th className="p-3 font-semibold">Laiks</th>
              <th className="p-3 font-semibold"><span className="whitespace-nowrap">Notikums <HelpTip topic="game.protocol" label="Protokols" /></span></th>
              <th className="p-3 font-semibold">Puse</th>
              <th className="p-3 font-semibold">Spēlētājs</th>
              <th className="p-3" />
            </tr>
          </thead>
          {order.map((key, index) => {
            const position = events.findIndex((event) => `e${event.id}` === key);
            if (position >= 0) {
              const event = events[position];
              return (
                <EventRows
                  key={key}
                  event={event}
                  label={`${timeText(event)} ${EVENT_KIND_LABELS[event.kind] ?? event.kind}: ${nameOf(event.playerId, event.playerName) ?? "nav norādīts"} (№ ${position + 1})`}
                  editor={rowEditor}
                  sides={sides}
                  options={options}
                  nameOf={nameOf}
                  sequence={isReordered ? String(index) : String(event.sequence ?? "none")}
                  place={index + 1}
                  arrows={arrows(key, index)}
                />
              );
            }
            const draft = editor.drafts.find((candidate) => candidate.key === key)!;
            return <DraftRows key={key} draft={draft} editor={editor} sides={sides} sequence={isReordered ? index : null} arrows={arrows(key, index)} />;
          })}
          {order.length === 0 && (
            <tbody>
              <tr>
                <td colSpan={5} className="p-8 text-center text-slate-400">Protokolā vēl nav notikumu.</td>
              </tr>
            </tbody>
          )}
        </table>
      </TableScroll>
      <section aria-labelledby="new-event-title" className="rounded-xl bg-white p-4 shadow-sm">
        <h2 id="new-event-title" className="mb-3 text-sm font-bold text-club-navy">Jauns notikums</h2>
        <NewEvent editor={editor} sides={sides} options={options} nameOf={nameOf} />
      </section>
      {editor.saveBar}
      {editor.dialog}
    </div>
  );
}

function EventRows({ event, label, editor, sides, options, nameOf, sequence, place, arrows }: {
  event: ProtocolEvent;
  label: string;
  editor: CollectedEditor;
  sides: Sides;
  options: Options;
  nameOf: (id: number | null, text: string | null) => string | null;
  sequence: string;
  place: number;
  arrows: React.ReactNode;
}) {
  const key = `e${event.id}`;
  const isRemoved = editor.isRemoved(key);
  const second = nameOf(event.secondPlayerId, event.secondPlayerName);
  const struck = isRemoved ? "line-through" : "";
  return (
    // One body per line, so both of its rows are named the same in the window.
    <tbody data-row-label={label} className={editor.isChanged(key) ? CHANGED_ROW_CLASS : undefined}>
      <tr className="border-t border-slate-100 align-top">
        <td className={`whitespace-nowrap p-3 tabular-nums text-slate-500 ${struck}`}>{timeText(event)}</td>
        <td className={`p-3 font-semibold text-club-navy ${struck}`}>{EVENT_KIND_LABELS[event.kind] ?? event.kind}</td>
        <td className="p-3 text-slate-500">{sides[event.side].name}</td>
        <td className={`p-3 text-club-navy ${struck}`}>
          {nameOf(event.playerId, event.playerName) ?? <span className="text-slate-400">nav norādīts</span>}
          {second && <span className="block text-xs text-slate-500">{SECOND_LABELS[event.kind] ?? "Otrs dalībnieks"}: {second}</span>}
        </td>
        <td className="p-3">
          <input form={editor.formId} type="hidden" name={rowField(key, SEQUENCE_FIELD)} value={sequence} disabled={isRemoved} data-change-label="Vieta sarakstā" data-change-text={String(place)} />
          <RowMarks editor={editor} rowKey={key} version={event.version} />
          <RowActions editor={editor} rowKey={key} label={label}>{arrows}</RowActions>
        </td>
      </tr>
      <tr className="border-b border-slate-100">
        <td colSpan={5} className="px-3 pb-3">
          <RowError editor={editor} rowKey={key} />
          <details>
            <summary className="cursor-pointer text-xs font-semibold text-slate-500">Labot</summary>
            {/* As wide as the table's frame and held at its left, so on a phone it is filled without scrolling sideways. */}
            <fieldset key={editor.fieldsKey(key)} disabled={isRemoved} className="sticky left-3 mt-2 min-w-0 max-w-[calc(100cqw-1.5rem)]">
              <EventFields formId={editor.formId} name={(field) => rowField(key, field)} event={event} sides={sides} options={options} nameOf={nameOf} />
            </fieldset>
          </details>
        </td>
      </tr>
    </tbody>
  );
}

function DraftRows({ draft, editor, sides, sequence, arrows }: {
  draft: Draft;
  editor: CollectedEditor;
  sides: Sides;
  /** The new line's place, once the arrows were used; null: at the end. */
  sequence: number | null;
  arrows: React.ReactNode;
}) {
  const { values } = draft;
  return (
    <tbody data-row-label={`+ ${draft.label}`} className={CHANGED_ROW_CLASS}>
      <tr className="border-b border-t border-slate-100 align-top">
        <td className="whitespace-nowrap p-3 tabular-nums text-slate-500">+ {values.minute ? `${values.minute}${values.addedMinutes ? `+${values.addedMinutes}` : ""}'` : "—"}</td>
        <td className="p-3 font-semibold text-club-navy">{EVENT_KIND_LABELS[values.kind]}</td>
        <td className="p-3 text-slate-500">{sides[values.side as EventSide].name}</td>
        <td className="p-3 text-club-navy">
          {draft.summary}
          <DraftFields editor={editor} draft={draft} />
          {sequence !== null && <input form={editor.formId} type="hidden" name={draftField(draft.kind, draft.key, SEQUENCE_FIELD)} value={sequence} />}
          <RowError editor={editor} rowKey={draft.key} />
        </td>
        <td className="p-3">
          <div className="flex items-center justify-end gap-1">
            {arrows}
            <DropDraft editor={editor} draft={draft} />
          </div>
        </td>
      </tr>
    </tbody>
  );
}

function PersonFields({ formId, label, help, idName, textName, idLabel, textLabel, idValue, textValue, options, fromList, keptName }: {
  formId?: string;
  label: string;
  help?: ReactNode;
  idName: string;
  textName: string;
  idLabel: string;
  textLabel: string;
  idValue: number | null;
  textValue: string | null;
  options: Options;
  /** False for a person of the opponent: only the name is typed. */
  fromList: boolean;
  /** A player the stored line names where there is no list: stays unless a name is typed. */
  keptName?: string | null;
}) {
  return (
    <div className="min-w-56 flex-1">
      <span className="block text-xs font-semibold text-club-navy">{label} {help}</span>
      {fromList && <select form={formId} name={idName} defaultValue={idValue ?? ""} aria-label={`${label}: no saraksta`} data-change-label={idLabel} className={`${FIELD_CLASS} mt-1`}>
        <option value="">— no saraksta nav izvēlēts —</option>
        {options.lineupPlayers.length > 0 && (
          <optgroup label="Spēles sastāvs">{options.lineupPlayers.map((player) => <option key={player.id} value={player.id}>{player.name}</option>)}</optgroup>
        )}
        {options.rosterPlayers.length > 0 && (
          <optgroup label="Pieteikuma sastāvs">{options.rosterPlayers.map((player) => <option key={player.id} value={player.id}>{player.name}</option>)}</optgroup>
        )}
        {options.otherPlayers.length > 0 && (
          <optgroup label="Citi (jau minēti notikumos)">{options.otherPlayers.map((player) => <option key={player.id} value={player.id}>{player.name}</option>)}</optgroup>
        )}
      </select>}
      <input form={formId} type="text" name={textName} defaultValue={textValue ?? ""} placeholder={fromList ? "vai vārds tekstā (nezināms)" : "pretinieka spēlētāja vārds"} aria-label={`${label}: vārds tekstā`} data-change-label={textLabel} className={`${FIELD_CLASS} mt-1`} />
      {keptName && <span className="mt-1 block text-xs text-slate-400">Ierakstā ir spēlētājs „{keptName}”: viņš paliek, ja vārdu neieraksta.</span>}
    </div>
  );
}

/** The fields of one event: of an existing line (they belong to the save form) or of the form for a new one. */
function EventFields({ formId, name, event, sides, options, nameOf }: {
  formId?: string;
  name: (field: string) => string;
  event: ProtocolEvent | null;
  sides: Sides;
  options: Options;
  nameOf: (id: number | null, text: string | null) => string | null;
}) {
  const isOurs = { home: sides.home.isOurs, away: sides.away.isOurs };
  const startKind = event?.kind ?? "goal";
  const startSide = event?.side ?? defaultEventSide(isOurs.home, isOurs.away);
  const [kind, setKind] = useState(startKind);
  const [side, setSide] = useState<EventSide>(startSide);
  const people = eventPeople(kind, side, isOurs);
  const kept = (person: "player" | "second", id: number | null, fromList: boolean) =>
    event !== null && id !== null && !fromList && keepsStoredPlayer(person, event, { kind, side }) ? nameOf(id, null) : null;
  const help = (topic: HelpKey, label: string) => (event === null ? <HelpTip topic={topic} label={label} /> : null);
  const number = (field: string, label: string, value: number | null, tip?: ReactNode) => (
    <label className="block text-xs font-semibold text-club-navy">
      {label} {tip}
      <input form={formId} type="number" name={name(field)} min={0} step={1} defaultValue={value ?? ""} data-change-label={label} className={`${FIELD_CLASS} mt-1 w-20`} />
    </label>
  );
  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-end gap-3">
        <label className="block text-xs font-semibold text-club-navy">
          Veids {help("game.eventKind", "Veids")}
          <select form={formId} name={name("kind")} required defaultValue={startKind} onChange={(change) => setKind(change.target.value)} data-change-label="Veids" className={`${FIELD_CLASS} mt-1`}>
            {Object.entries(EVENT_KIND_LABELS).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
          </select>
        </label>
        <label className="block text-xs font-semibold text-club-navy">
          Puse {help("game.eventSide", "Puse")}
          <select form={formId} name={name("side")} required defaultValue={startSide} onChange={(change) => setSide(change.target.value as EventSide)} data-change-label="Puse" className={`${FIELD_CLASS} mt-1`}>
            <option value="home">{sides.home.name}</option>
            <option value="away">{sides.away.name}</option>
          </select>
        </label>
        {number("minute", "Minūte", event?.minute ?? null, help("game.eventTime", "Minūte"))}
        {number("addedMinutes", "+ pievienotās", event?.addedMinutes ?? null)}
        {number("second", "Sekunde", event?.second ?? null)}
      </div>
      <div className="flex flex-wrap gap-3">
        <PersonFields formId={formId} fromList={people.playerFromList} keptName={kept("player", event?.playerId ?? null, people.playerFromList)} label="Spēlētājs" help={help("game.eventPlayer", "Spēlētājs")} idName={name("playerId")} textName={name("playerName")} idLabel="Spēlētājs" textLabel="Spēlētājs tekstā" idValue={event?.playerId ?? null} textValue={event?.playerName ?? null} options={options} />
        {people.hasSecond && <PersonFields formId={formId} fromList={people.secondFromList} keptName={kept("second", event?.secondPlayerId ?? null, people.secondFromList)} label="Otrs dalībnieks (piespēle / nomainītais)" help={help("game.eventSecond", "Otrs dalībnieks")} idName={name("secondPlayerId")} textName={name("secondPlayerName")} idLabel="Otrs dalībnieks" textLabel="Otrs dalībnieks tekstā" idValue={event?.secondPlayerId ?? null} textValue={event?.secondPlayerName ?? null} options={options} />}
      </div>
    </div>
  );
}

function NewEvent({ editor, sides, options, nameOf }: {
  editor: CollectedEditor;
  sides: Sides;
  options: Options;
  nameOf: (id: number | null, text: string | null) => string | null;
}) {
  // Drawn anew after each line added, so the next one starts empty.
  const [added, setAdded] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const add = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const values = Object.fromEntries([...new FormData(event.currentTarget)].map(([field, value]) => [field, String(value).trim()]));
    if ((values.playerId && values.playerName) || (values.secondPlayerId && values.secondPlayerName)) {
      return setError("Izvēlieties no saraksta vai ierakstiet vārdu, ne abus.");
    }
    if (values.addedMinutes && !values.minute) return setError("Pievienotās minūtes nevar būt bez minūtes.");
    setError(null);
    const player = nameOf(values.playerId ? Number(values.playerId) : null, values.playerName || null) ?? "nav norādīts";
    const second = nameOf(values.secondPlayerId ? Number(values.secondPlayerId) : null, values.secondPlayerName || null);
    const summary = second ? `${player} (${SECOND_LABELS[values.kind] ?? "otrs"}: ${second})` : player;
    const label = `${values.minute ? `${values.minute}'` : "—"} ${EVENT_KIND_LABELS[values.kind]}: ${player}`;
    editor.addDraft({ kind: "e", label, summary, values });
    setAdded((count) => count + 1);
  };
  return (
    <form key={added} onSubmit={add} className="flex flex-col gap-3">
      <EventFields name={(field) => field} event={null} sides={sides} options={options} nameOf={nameOf} />
      <div className="flex flex-wrap items-center gap-3">
        <button type="submit" disabled={editor.pending} className={ADD_BUTTON_CLASS}>+ Pievienot sarakstam</button>
        {error && <span role="alert" className="text-xs font-semibold text-club-red">{error}</span>}
      </div>
    </form>
  );
}
