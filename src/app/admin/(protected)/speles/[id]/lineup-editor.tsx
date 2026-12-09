"use client";

import { useActionState, useState } from "react";

import { AdminLink } from "@/components/admin/admin-link";
import { RefusableDeleteButton } from "@/components/admin/refusable-delete-button";
import { foldForSearch } from "@/lib/admin-suggestions";
import { STATUS_LABELS, type PersonStatus } from "@/lib/club-labels";
import { formatIsoBirthdate } from "@/lib/birthdate";

import { addLineupRow, removeLineupRow, updateLineupRow } from "../actions";

// Spēles → Sastāvs: for each of our sides the players of the game, by number. They are ticked from the entry's roster;
// a player outside the entry (a friendly) is any player of the club, or a new hidden one typed in. The shirt number,
// starter / substitute, captain and goalkeeper are the game's own and never change the entry's roster or the player.

export type LineupRow = {
  id: number;
  playerId: number;
  name: string;
  number: number | null;
  isStarter: boolean | null;
  isCaptain: boolean;
  isGoalkeeper: boolean;
};
type RosterPlayer = { id: number; name: string; number: number | null };
type ClubPlayer = { id: number; name: string; birthdate: string; status: PersonStatus };
type Mode = "roster" | "club" | "new";

const FIELD_CLASS = "w-full rounded-lg border border-slate-200 px-2 py-1.5 text-sm text-club-navy outline-none focus:border-club-red";
const MAX_SHOWN = 30;
const MODE_LABELS: Record<Mode, string> = { roster: "no pieteikuma sastāva", club: "cits kluba spēlētājs", new: "jauns spēlētājs" };

const starterValue = (value: boolean | null) => (value === null ? "" : value ? "1" : "0");

export function LineupEditor({ gameId, sides, clubPlayers }: {
  gameId: number;
  sides: { side: "home" | "away"; name: string; rows: LineupRow[]; roster: RosterPlayer[] }[];
  clubPlayers: ClubPlayer[];
}) {
  if (sides.length === 0) return <p className="rounded-xl bg-white p-8 text-center text-sm text-slate-400 shadow-sm">Spēlē nav mūsu komandas.</p>;
  return (
    <div className="flex flex-col gap-10">
      {sides.map((side) => (
        <section key={side.side} aria-labelledby={`lineup-${side.side}`}>
          <h2 id={`lineup-${side.side}`} className="mb-3 text-lg font-bold text-club-navy">{side.name}</h2>
          <table className="w-full overflow-hidden rounded-xl bg-white text-left text-sm shadow-sm">
            <thead>
              <tr className="border-b border-slate-200 text-slate-400">
                <th className="p-3 font-semibold">Spēlētājs</th>
                <th className="p-3 font-semibold">Numurs, sastāvā, kapteinis, vārtsargs</th>
                <th className="p-3" />
              </tr>
            </thead>
            <tbody>
              {side.rows.map((row) => <Row key={row.id} row={row} />)}
              {side.rows.length === 0 && (
                <tr>
                  <td colSpan={3} className="p-6 text-center text-slate-400">Spēles sastāvs nav aizpildīts.</td>
                </tr>
              )}
            </tbody>
          </table>
          {/* A new row remounts the form, so the next player starts from an empty one. */}
          <AddPlayer key={side.rows.length} gameId={gameId} side={side.side} roster={side.roster} inLineup={new Set(side.rows.map((row) => row.playerId))} allInLineup={new Set(sides.flatMap((other) => other.rows.map((row) => row.playerId)))} clubPlayers={clubPlayers} />
        </section>
      ))}
    </div>
  );
}

function Row({ row }: { row: LineupRow }) {
  const [state, formAction, pending] = useActionState(updateLineupRow.bind(null, row.id), undefined);
  return (
    <tr className="border-b border-slate-100 last:border-0">
      <td className="p-3 font-semibold text-club-navy">
        <AdminLink href={`/admin/speletaji/${row.playerId}`} className="hover:underline">{row.name}</AdminLink>
      </td>
      <td className="p-3">
        <form action={formAction} className="flex flex-wrap items-center gap-2">
          <input type="number" name="number" min={1} step={1} defaultValue={row.number ?? ""} aria-label="Numurs" className={`${FIELD_CLASS} w-20`} />
          <select name="isStarter" defaultValue={starterValue(row.isStarter)} aria-label="Pamatsastāvā vai rezervē" className={`${FIELD_CLASS} w-40`}>
            <option value="">nav norādīts</option>
            <option value="1">pamatsastāvā</option>
            <option value="0">rezervē</option>
          </select>
          <label className="flex items-center gap-1 text-xs text-club-navy"><input type="checkbox" name="isCaptain" defaultChecked={row.isCaptain} /> kapteinis</label>
          <label className="flex items-center gap-1 text-xs text-club-navy"><input type="checkbox" name="isGoalkeeper" defaultChecked={row.isGoalkeeper} /> vārtsargs</label>
          <button type="submit" disabled={pending} className="rounded-lg border border-slate-200 px-2 py-1.5 text-xs font-semibold text-club-navy hover:bg-slate-50 disabled:opacity-50">Saglabāt</button>
          {state?.error && <span role="alert" className="text-xs font-semibold text-club-red">{state.error}</span>}
          {state?.message && <span role="status" className="text-xs text-slate-500">{state.message}</span>}
        </form>
      </td>
      <td className="p-3">
        <RefusableDeleteButton action={removeLineupRow.bind(null, row.id)} confirmMessage={`Izņemt "${row.name}" no spēles sastāva?`} />
      </td>
    </tr>
  );
}

function AddPlayer({ gameId, side, roster, inLineup, allInLineup, clubPlayers }: {
  gameId: number;
  side: "home" | "away";
  roster: RosterPlayer[];
  inLineup: Set<number>;
  allInLineup: Set<number>;
  clubPlayers: ClubPlayer[];
}) {
  const [state, formAction, pending] = useActionState(addLineupRow.bind(null, gameId), undefined);
  const [mode, setMode] = useState<Mode>("roster");
  const [playerId, setPlayerId] = useState("");
  const [number, setNumber] = useState("");
  const [search, setSearch] = useState("");

  const folded = foldForSearch(search);
  const matches = folded ? clubPlayers.filter((player) => foldForSearch(player.name).includes(folded)).slice(0, MAX_SHOWN) : [];

  function pickRosterPlayer(value: string) {
    setPlayerId(value);
    // The entry's number is only a start: the game's own number is whatever is typed.
    const picked = roster.find((player) => String(player.id) === value);
    if (picked?.number !== null && picked?.number !== undefined) setNumber(String(picked.number));
  }

  return (
    <form action={formAction} className="mt-4 rounded-xl bg-white p-4 shadow-sm">
      <h3 className="mb-2 text-sm font-bold text-club-navy">Pievienot spēlētāju</h3>
      <input type="hidden" name="side" value={side} />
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
          {roster.map((player) => <option key={player.id} value={player.id} disabled={allInLineup.has(player.id)}>{player.name}{player.number === null ? "" : ` (${player.number})`}{inLineup.has(player.id) ? " — jau sastāvā" : ""}</option>)}
        </select>
      )}
      {mode === "club" && (
        <div>
          <input type="search" value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Meklēt pēc vārda…" aria-label="Meklēt kluba spēlētāju" className={FIELD_CLASS} />
          <input type="hidden" name="playerId" value={playerId} />
          <ul className="mt-2 max-h-56 overflow-y-auto rounded-lg border border-slate-200">
            {matches.map((player) => (
              <li key={player.id}>
                <button type="button" disabled={allInLineup.has(player.id)} onClick={() => setPlayerId(String(player.id))} className={`flex w-full items-center justify-between gap-2 px-3 py-1.5 text-left text-sm hover:bg-slate-50 disabled:opacity-40 ${String(player.id) === playerId ? "bg-slate-100 font-semibold" : ""}`}>
                  <span className="text-club-navy">{player.name} <span className="text-slate-400">({formatIsoBirthdate(player.birthdate)}, {STATUS_LABELS[player.status]})</span></span>
                  {allInLineup.has(player.id) && <span className="text-xs">jau sastāvā</span>}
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
        <button type="submit" disabled={pending || (mode === "club" && !playerId)} className="rounded-lg bg-club-red px-3 py-1.5 text-xs font-semibold text-white hover:bg-club-red-dark disabled:opacity-50">+ Pievienot</button>
        {state?.error && <span role="alert" className="text-xs font-semibold text-club-red">{state.error}</span>}
        {state?.message && <span role="status" className="text-xs text-slate-500">{state.message}</span>}
      </div>
    </form>
  );
}
