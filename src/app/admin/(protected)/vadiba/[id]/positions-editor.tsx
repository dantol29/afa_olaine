"use client";

import { useActionState, useState } from "react";

import { RefusableDeleteButton } from "@/components/admin/refusable-delete-button";

import { addPosition, deletePosition } from "../actions";

// Amati: the person's positions, each a role in a team or in the whole club ("Klubs"). Inactive teams are history,
// so the team choice hides them unless "rādīt visus" is ticked.

type Position = { id: number; roleName: string; teamName: string | null; teamIsActive: boolean | null };
type TeamOption = { id: number; name: string; sportId: number; sportName: string; isActive: boolean };

const FIELD_CLASS = "mt-1.5 w-full rounded-lg border border-slate-200 px-3 py-2 text-sm text-club-navy outline-none focus:border-club-red";

export function PositionsEditor({ staffId, positions, roles, teams }: {
  staffId: number;
  positions: Position[];
  roles: { id: number; name: string }[];
  teams: TeamOption[];
}) {
  const [state, formAction, pending] = useActionState(addPosition.bind(null, staffId), undefined);
  const [showAll, setShowAll] = useState(false);
  const shownTeams = showAll ? teams : teams.filter((team) => team.isActive);
  const sports = [...new Map(shownTeams.map((team) => [team.sportId, team.sportName])).entries()];

  return (
    <div className="max-w-2xl">
      <table className="w-full overflow-hidden rounded-xl bg-white text-left text-sm shadow-sm">
        <thead>
          <tr className="border-b border-slate-200 text-slate-400">
            <th className="p-4 font-semibold">Komanda</th>
            <th className="p-4 font-semibold">Loma</th>
            <th className="p-4" />
          </tr>
        </thead>
        <tbody>
          {positions.map((position) => (
            <tr key={position.id} className="border-b border-slate-100 last:border-0">
              <td className="p-4 font-semibold text-club-navy">
                {position.teamName ?? "Klubs"}
                {position.teamIsActive === false && <span className="ml-2 text-xs font-normal text-slate-400">neaktīva</span>}
              </td>
              <td className="p-4 text-slate-500">{position.roleName}</td>
              <td className="p-4">
                <RefusableDeleteButton
                  action={deletePosition.bind(null, position.id)}
                  confirmMessage={`Noņemt amatu "${position.teamName ?? "Klubs"} — ${position.roleName}"?`}
                />
              </td>
            </tr>
          ))}
          {positions.length === 0 && (
            <tr>
              <td colSpan={3} className="p-8 text-center text-slate-400">Amatu vēl nav; bez amata profilā loma netiek rādīta.</td>
            </tr>
          )}
        </tbody>
      </table>

      <form action={formAction} className="mt-6 rounded-xl bg-white p-4 shadow-sm">
        <h2 className="text-sm font-bold text-club-navy">Pievienot amatu</h2>
        <div className="mt-2 flex flex-wrap gap-4">
          <label className="block min-w-48 flex-1 text-sm font-semibold text-club-navy">
            Loma
            <select name="roleId" required defaultValue="" className={FIELD_CLASS}>
              <option value="" disabled>Izvēlies...</option>
              {roles.map((role) => <option key={role.id} value={role.id}>{role.name}</option>)}
            </select>
          </label>
          <label className="block min-w-48 flex-1 text-sm font-semibold text-club-navy">
            Komanda
            <select name="teamId" defaultValue="" className={FIELD_CLASS}>
              <option value="">Klubs (visam klubam)</option>
              {sports.map(([sportId, sportName]) => (
                <optgroup key={sportId} label={sportName}>
                  {shownTeams.filter((team) => team.sportId === sportId).map((team) => (
                    <option key={team.id} value={team.id}>{team.isActive ? team.name : `${team.name} (neaktīva)`}</option>
                  ))}
                </optgroup>
              ))}
            </select>
          </label>
        </div>
        <label className="mt-2 flex items-center gap-2 text-sm text-club-navy">
          <input type="checkbox" checked={showAll} onChange={(event) => setShowAll(event.target.checked)} />
          Rādīt visus (arī neaktīvās komandas)
        </label>
        {roles.length === 0 && <p className="mt-2 text-xs text-slate-400">Vispirms izveidojiet lomu cilnē Vadība → Lomas.</p>}
        {state?.error && <p role="alert" className="mt-2 text-sm font-semibold text-club-red">{state.error}</p>}
        <button
          type="submit"
          disabled={pending}
          className="mt-4 rounded-lg bg-club-red px-4 py-2 text-sm font-semibold text-white transition hover:bg-club-red-dark disabled:opacity-50"
        >
          + Pievienot
        </button>
      </form>
    </div>
  );
}
