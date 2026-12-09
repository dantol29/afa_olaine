"use client";

import { ArrowDown, ArrowUp } from "lucide-react";
import { useActionState, useTransition } from "react";

import { RefusableDeleteButton } from "@/components/admin/refusable-delete-button";

import { deleteGameEvent, moveGameEvent, saveGameEvent } from "../actions";

// Spēles → Protokols: the lines of the protocol in their order, each editable, and a form for a new one. The author
// is picked from this game's lineup and the entries' rosters (so a player outside the entry, once put into the
// lineup, is picked here too) or typed as text (an opponent, or one of ours not yet known). Order is by the arrows.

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
};
type PlayerOption = { id: number; name: string };
type SideInfo = { name: string; isOurs: boolean };

export const EVENT_KIND_LABELS: Record<string, string> = {
  goal: "Vārti", penalty_goal: "Vārti no 11 m", penalty_goal_10m: "Vārti no 10 m", own_goal: "Pašgols", missed_penalty: "Neizdevies soda sitiens",
  yellow: "Dzeltenā kartīte", second_yellow: "Otrā dzeltenā", red: "Sarkanā kartīte", substitution: "Maiņa",
};
const SECOND_LABELS: Record<string, string> = { goal: "Piespēle", penalty_goal: "Piespēle", penalty_goal_10m: "Piespēle", substitution: "Nomainītais (izgāja)" };

const FIELD_CLASS = "w-full rounded-lg border border-slate-200 px-2 py-1.5 text-sm text-club-navy outline-none focus:border-club-red";

function timeText(event: ProtocolEvent): string {
  if (event.minute === null) return "—";
  const added = event.addedMinutes ? `+${event.addedMinutes}` : "";
  const seconds = event.second === null ? "" : `:${String(event.second).padStart(2, "0")}`;
  return `${event.minute}${added}${seconds}'`;
}

export function ProtocolEditor({ gameId, home, away, events, lineupPlayers, rosterPlayers, otherPlayers }: {
  gameId: number;
  home: SideInfo;
  away: SideInfo;
  events: ProtocolEvent[];
  /** Players of this game's lineup, then those of the entries' rosters who are not in it. */
  lineupPlayers: PlayerOption[];
  rosterPlayers: PlayerOption[];
  /** Players the events name who are in neither list. */
  otherPlayers: PlayerOption[];
}) {
  const sides = { home, away };
  const options = { lineupPlayers, rosterPlayers, otherPlayers };
  const nameOf = (id: number | null, text: string | null) =>
    id === null ? text : [...lineupPlayers, ...rosterPlayers, ...otherPlayers].find((player) => player.id === id)?.name ?? `Spēlētājs ${id}`;

  return (
    <div className="flex flex-col gap-6">
      <table className="w-full overflow-hidden rounded-xl bg-white text-left text-sm shadow-sm">
        <thead>
          <tr className="border-b border-slate-200 text-slate-400">
            <th className="p-3 font-semibold">Laiks</th>
            <th className="p-3 font-semibold">Notikums</th>
            <th className="p-3 font-semibold">Puse</th>
            <th className="p-3 font-semibold">Spēlētājs</th>
            <th className="p-3" />
          </tr>
        </thead>
        <tbody>
          {events.map((event, index) => (
            <EventRow key={event.id} gameId={gameId} event={event} isFirst={index === 0} isLast={index === events.length - 1} sides={sides} options={options} nameOf={nameOf} />
          ))}
          {events.length === 0 && (
            <tr>
              <td colSpan={5} className="p-8 text-center text-slate-400">Protokolā vēl nav notikumu.</td>
            </tr>
          )}
        </tbody>
      </table>
      <section aria-labelledby="new-event-title" className="rounded-xl bg-white p-4 shadow-sm">
        <h2 id="new-event-title" className="mb-3 text-sm font-bold text-club-navy">Jauns notikums</h2>
        <EventForm gameId={gameId} event={null} sides={sides} options={options} />
      </section>
    </div>
  );
}

function EventRow({ gameId, event, isFirst, isLast, sides, options, nameOf }: {
  gameId: number;
  event: ProtocolEvent;
  isFirst: boolean;
  isLast: boolean;
  sides: Record<"home" | "away", SideInfo>;
  options: { lineupPlayers: PlayerOption[]; rosterPlayers: PlayerOption[]; otherPlayers: PlayerOption[] };
  nameOf: (id: number | null, text: string | null) => string | null;
}) {
  const [isMoving, startMoving] = useTransition();
  const second = nameOf(event.secondPlayerId, event.secondPlayerName);
  return (
    <>
      <tr className="border-t border-slate-100 align-top">
        <td className="whitespace-nowrap p-3 tabular-nums text-slate-500">{timeText(event)}</td>
        <td className="p-3 font-semibold text-club-navy">{EVENT_KIND_LABELS[event.kind] ?? event.kind}</td>
        <td className="p-3 text-slate-500">{sides[event.side].name}</td>
        <td className="p-3 text-club-navy">
          {nameOf(event.playerId, event.playerName) ?? <span className="text-slate-400">nav norādīts</span>}
          {second && <span className="block text-xs text-slate-500">{SECOND_LABELS[event.kind] ?? "Otrs dalībnieks"}: {second}</span>}
        </td>
        <td className="p-3">
          <div className="flex items-center justify-end gap-1">
            <button type="button" aria-label="Pārvietot augšup" title="Augšup" disabled={isFirst || isMoving} onClick={() => startMoving(() => void moveGameEvent(event.id, "up"))} className="flex h-8 w-8 items-center justify-center rounded-lg text-club-navy hover:bg-club-gray-light disabled:opacity-30">
              <ArrowUp className="h-4 w-4" />
            </button>
            <button type="button" aria-label="Pārvietot lejup" title="Lejup" disabled={isLast || isMoving} onClick={() => startMoving(() => void moveGameEvent(event.id, "down"))} className="flex h-8 w-8 items-center justify-center rounded-lg text-club-navy hover:bg-club-gray-light disabled:opacity-30">
              <ArrowDown className="h-4 w-4" />
            </button>
            <RefusableDeleteButton action={deleteGameEvent.bind(null, event.id)} confirmMessage="Dzēst šo notikumu?" />
          </div>
        </td>
      </tr>
      <tr className="border-b border-slate-100 last:border-0">
        <td colSpan={5} className="px-3 pb-3">
          <details>
            <summary className="cursor-pointer text-xs font-semibold text-slate-500">Labot</summary>
            <div className="mt-2">
              <EventForm gameId={gameId} event={event} sides={sides} options={options} />
            </div>
          </details>
        </td>
      </tr>
    </>
  );
}

function PersonFields({ label, idName, textName, idValue, textValue, options }: {
  label: string;
  idName: string;
  textName: string;
  idValue: number | null;
  textValue: string | null;
  options: { lineupPlayers: PlayerOption[]; rosterPlayers: PlayerOption[]; otherPlayers: PlayerOption[] };
}) {
  return (
    <div className="min-w-56 flex-1">
      <span className="block text-xs font-semibold text-club-navy">{label}</span>
      <select name={idName} defaultValue={idValue ?? ""} aria-label={`${label}: no saraksta`} className={`${FIELD_CLASS} mt-1`}>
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
      </select>
      <input type="text" name={textName} defaultValue={textValue ?? ""} placeholder="vai vārds tekstā (pretinieks, nezināms)" aria-label={`${label}: vārds tekstā`} className={`${FIELD_CLASS} mt-1`} />
    </div>
  );
}

function EventForm({ gameId, event, sides, options }: {
  gameId: number;
  event: ProtocolEvent | null;
  sides: Record<"home" | "away", SideInfo>;
  options: { lineupPlayers: PlayerOption[]; rosterPlayers: PlayerOption[]; otherPlayers: PlayerOption[] };
}) {
  const [state, formAction, pending] = useActionState(saveGameEvent.bind(null, gameId, event?.id ?? null), undefined);
  const number = (name: string, label: string, value: number | null, width: string) => (
    <label className="block text-xs font-semibold text-club-navy">
      {label}
      <input type="number" name={name} min={0} step={1} defaultValue={value ?? ""} className={`${FIELD_CLASS} mt-1 ${width}`} />
    </label>
  );
  return (
    <form action={formAction} className="flex flex-col gap-3">
      <div className="flex flex-wrap items-end gap-3">
        <label className="block text-xs font-semibold text-club-navy">
          Veids
          <select name="kind" required defaultValue={event?.kind ?? "goal"} className={`${FIELD_CLASS} mt-1`}>
            {Object.entries(EVENT_KIND_LABELS).map(([kind, label]) => <option key={kind} value={kind}>{label}</option>)}
          </select>
        </label>
        <label className="block text-xs font-semibold text-club-navy">
          Puse
          <select name="side" required defaultValue={event?.side ?? "home"} className={`${FIELD_CLASS} mt-1`}>
            <option value="home">{sides.home.name}</option>
            <option value="away">{sides.away.name}</option>
          </select>
        </label>
        {number("minute", "Minūte", event?.minute ?? null, "w-20")}
        {number("addedMinutes", "+ pievienotās", event?.addedMinutes ?? null, "w-20")}
        {number("second", "Sekunde", event?.second ?? null, "w-20")}
      </div>
      <div className="flex flex-wrap gap-3">
        <PersonFields label="Spēlētājs" idName="playerId" textName="playerName" idValue={event?.playerId ?? null} textValue={event?.playerName ?? null} options={options} />
        <PersonFields label="Otrs dalībnieks (piespēle / nomainītais)" idName="secondPlayerId" textName="secondPlayerName" idValue={event?.secondPlayerId ?? null} textValue={event?.secondPlayerName ?? null} options={options} />
      </div>
      <div className="flex flex-wrap items-center gap-3">
        <button type="submit" disabled={pending} className="rounded-lg bg-club-red px-3 py-1.5 text-xs font-semibold text-white hover:bg-club-red-dark disabled:opacity-50">
          {event ? "Saglabāt" : "+ Pievienot"}
        </button>
        {state?.error && <span role="alert" className="text-xs font-semibold text-club-red">{state.error}</span>}
        {state?.message && <span role="status" className="text-xs text-slate-500">{state.message}</span>}
      </div>
    </form>
  );
}
