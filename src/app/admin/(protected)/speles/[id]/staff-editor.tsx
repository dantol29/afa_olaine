"use client";

import { useActionState, useState } from "react";

import { AdminLink } from "@/components/admin/admin-link";
import { RefusableDeleteButton } from "@/components/admin/refusable-delete-button";

import { addGameStaffRow, addReferee, removeGameStaffRow, removeReferee } from "../actions";

// Spēles → Vadība un tiesneši: the club's people on each of our sides with the role as the protocol writes it (a person
// who is not known yet is typed by name and kept as a hidden staff record), and the referees by name and role.

type StaffRow = { id: number; staffId: number; name: string; roleText: string | null };
type RefereeRow = { id: number; name: string; roleText: string | null };

const FIELD_CLASS = "w-full rounded-lg border border-slate-200 px-2 py-1.5 text-sm text-club-navy outline-none focus:border-club-red";
const SUBMIT_CLASS = "rounded-lg bg-club-red px-3 py-1.5 text-xs font-semibold text-white hover:bg-club-red-dark disabled:opacity-50";

export function StaffEditor({ gameId, sides, staffChoices, referees }: {
  gameId: number;
  sides: { side: "home" | "away"; name: string; rows: StaffRow[] }[];
  staffChoices: { id: number; name: string }[];
  referees: RefereeRow[];
}) {
  return (
    <div className="flex flex-col gap-10">
      {sides.map((side) => (
        <section key={side.side} aria-labelledby={`staff-${side.side}`}>
          <h2 id={`staff-${side.side}`} className="mb-3 text-lg font-bold text-club-navy">Vadība: {side.name}</h2>
          <table className="w-full overflow-hidden rounded-xl bg-white text-left text-sm shadow-sm">
            <tbody>
              {side.rows.map((row) => (
                <tr key={row.id} className="border-b border-slate-100 last:border-0">
                  <td className="p-3 font-semibold text-club-navy">
                    <AdminLink href={`/admin/vadiba/${row.staffId}`} className="hover:underline">{row.name}</AdminLink>
                  </td>
                  <td className="p-3 text-slate-500">{row.roleText ?? "—"}</td>
                  <td className="p-3"><RefusableDeleteButton action={removeGameStaffRow.bind(null, row.id)} confirmMessage={`Izņemt "${row.name}" no šīs spēles vadības?`} /></td>
                </tr>
              ))}
              {side.rows.length === 0 && (
                <tr>
                  <td className="p-6 text-center text-slate-400">Vadība nav norādīta.</td>
                </tr>
              )}
            </tbody>
          </table>
          <AddStaff key={side.rows.length} gameId={gameId} side={side.side} staffChoices={staffChoices} />
        </section>
      ))}

      <section aria-labelledby="referees-title">
        <h2 id="referees-title" className="mb-3 text-lg font-bold text-club-navy">Tiesneši</h2>
        <table className="w-full overflow-hidden rounded-xl bg-white text-left text-sm shadow-sm">
          <tbody>
            {referees.map((referee) => (
              <tr key={referee.id} className="border-b border-slate-100 last:border-0">
                <td className="p-3 font-semibold text-club-navy">{referee.name}</td>
                <td className="p-3 text-slate-500">{referee.roleText ?? "—"}</td>
                <td className="p-3"><RefusableDeleteButton action={removeReferee.bind(null, referee.id)} confirmMessage={`Izņemt tiesnesi "${referee.name}"?`} /></td>
              </tr>
            ))}
            {referees.length === 0 && (
              <tr>
                <td className="p-6 text-center text-slate-400">Tiesneši nav norādīti.</td>
              </tr>
            )}
          </tbody>
        </table>
        <AddReferee key={referees.length} gameId={gameId} />
      </section>
    </div>
  );
}

function AddStaff({ gameId, side, staffChoices }: { gameId: number; side: "home" | "away"; staffChoices: { id: number; name: string }[] }) {
  const [state, formAction, pending] = useActionState(addGameStaffRow.bind(null, gameId), undefined);
  const [isNew, setIsNew] = useState(false);
  return (
    <form action={formAction} className="mt-4 flex flex-wrap items-center gap-2 rounded-xl bg-white p-4 shadow-sm">
      <input type="hidden" name="side" value={side} />
      {isNew
        ? <input type="text" name="newName" required placeholder="Vārds Uzvārds" aria-label="Jaunā cilvēka vārds" className={`${FIELD_CLASS} min-w-48 flex-1`} />
        : (
          <select name="staffId" required defaultValue="" aria-label="Cilvēks no vadības saraksta" className={`${FIELD_CLASS} min-w-48 flex-1`}>
            <option value="" disabled>Izvēlies...</option>
            {staffChoices.map((person) => <option key={person.id} value={person.id}>{person.name}</option>)}
          </select>
        )}
      <input type="text" name="roleText" placeholder="Loma (Galvenais treneris)" aria-label="Loma" className={`${FIELD_CLASS} w-56`} />
      <label className="flex items-center gap-1 text-xs text-club-navy">
        <input type="checkbox" checked={isNew} onChange={(event) => setIsNew(event.target.checked)} /> jauns cilvēks (slēpts)
      </label>
      <button type="submit" disabled={pending} className={SUBMIT_CLASS}>+ Pievienot</button>
      {state?.error && <span role="alert" className="text-xs font-semibold text-club-red">{state.error}</span>}
    </form>
  );
}

function AddReferee({ gameId }: { gameId: number }) {
  const [state, formAction, pending] = useActionState(addReferee.bind(null, gameId), undefined);
  return (
    <form action={formAction} className="mt-4 flex flex-wrap items-center gap-2 rounded-xl bg-white p-4 shadow-sm">
      <input type="text" name="name" required placeholder="Vārds Uzvārds" aria-label="Tiesneša vārds" className={`${FIELD_CLASS} min-w-48 flex-1`} />
      <input type="text" name="roleText" placeholder="Loma (Galvenais tiesnesis)" aria-label="Loma" className={`${FIELD_CLASS} w-56`} />
      <button type="submit" disabled={pending} className={SUBMIT_CLASS}>+ Pievienot</button>
      {state?.error && <span role="alert" className="text-xs font-semibold text-club-red">{state.error}</span>}
    </form>
  );
}
