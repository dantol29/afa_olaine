"use client";

import { ArrowDown, ArrowUp } from "lucide-react";
import { useActionState } from "react";

import { RefusableDeleteButton } from "@/components/admin/refusable-delete-button";

import { createRole, deleteRole, moveRole, updateRole } from "./actions";

// Vadība → Lomas: roles in display order (the head coach first). Arrows move a role one place; the name and order
// are edited in the row; a role still used by positions cannot be deleted.

type Role = { id: number; name: string; sortOrder: number | null; positions: number };

const FIELD_CLASS = "w-full rounded-lg border border-slate-200 px-3 py-2 text-sm text-club-navy outline-none focus:border-club-red";
const BUTTON_CLASS = "rounded-lg bg-club-red px-3 py-2 text-sm font-semibold text-white transition hover:bg-club-red-dark disabled:opacity-50";
const ARROW_CLASS = "flex h-8 w-8 items-center justify-center rounded-lg border border-slate-200 text-club-navy transition hover:bg-club-gray-light disabled:cursor-not-allowed disabled:opacity-30";

function RoleRow({ role, isFirst, isLast }: { role: Role; isFirst: boolean; isLast: boolean }) {
  const [state, formAction, pending] = useActionState(updateRole.bind(null, role.id), undefined);
  const formId = `role-${role.id}`;
  return (
    <tr className="border-b border-slate-100 align-top last:border-0">
      <td className="p-3">
        <form id={formId} action={formAction} />
        <input form={formId} type="text" name="name" required defaultValue={role.name} aria-label="Nosaukums" className={FIELD_CLASS} />
        {state?.error && <p role="alert" className="mt-1 text-xs font-semibold text-club-red">{state.error}</p>}
      </td>
      <td className="w-28 p-3">
        <input form={formId} type="number" name="sortOrder" step={1} defaultValue={role.sortOrder ?? ""} aria-label="Secība" className={FIELD_CLASS} />
      </td>
      <td className="p-3 text-slate-500">{role.positions}</td>
      <td className="p-3">
        <div className="flex items-center justify-end gap-2">
          <button form={formId} type="submit" disabled={pending} className={BUTTON_CLASS}>{pending ? "Saglabā..." : "Saglabāt"}</button>
          <form action={moveRole.bind(null, role.id, "up")}>
            <button type="submit" disabled={isFirst} aria-label={`Pārvietot "${role.name}" uz augšu`} title="Uz augšu" className={ARROW_CLASS}>
              <ArrowUp className="h-4 w-4" />
            </button>
          </form>
          <form action={moveRole.bind(null, role.id, "down")}>
            <button type="submit" disabled={isLast} aria-label={`Pārvietot "${role.name}" uz leju`} title="Uz leju" className={ARROW_CLASS}>
              <ArrowDown className="h-4 w-4" />
            </button>
          </form>
          <RefusableDeleteButton action={deleteRole.bind(null, role.id)} confirmMessage={`Dzēst lomu "${role.name}"?`} />
        </div>
      </td>
    </tr>
  );
}

export function RolesTable({ roles }: { roles: Role[] }) {
  const [state, formAction, pending] = useActionState(createRole, undefined);
  return (
    <div>
      <table className="w-full overflow-hidden rounded-xl bg-white text-left text-sm shadow-sm">
        <thead>
          <tr className="border-b border-slate-200 text-slate-400">
            <th className="p-3 font-semibold">Loma</th>
            <th className="p-3 font-semibold">Secība</th>
            <th className="p-3 font-semibold">Amati</th>
            <th className="p-3" />
          </tr>
        </thead>
        <tbody>
          {roles.map((role, index) => (
            <RoleRow key={`${role.id}:${role.name}:${role.sortOrder}`} role={role} isFirst={index === 0} isLast={index === roles.length - 1} />
          ))}
          {roles.length === 0 && (
            <tr>
              <td colSpan={4} className="p-8 text-center text-slate-400">Vēl nav nevienas lomas.</td>
            </tr>
          )}
        </tbody>
      </table>
      <p className="mt-2 text-xs text-slate-400">Lomas bez secības tiek rādītas pēc lomām ar secību, pēc nosaukuma.</p>

      <form action={formAction} className="mt-6 flex max-w-xl flex-wrap items-end gap-3">
        <label className="block flex-1 text-sm font-semibold text-club-navy">
          Jauna loma
          <input type="text" name="name" required placeholder="Trenera asistents" className={`mt-1.5 ${FIELD_CLASS}`} />
        </label>
        <label className="block w-28 text-sm font-semibold text-club-navy">
          Secība
          <input type="number" name="sortOrder" step={1} className={`mt-1.5 ${FIELD_CLASS}`} />
        </label>
        <button type="submit" disabled={pending} className={BUTTON_CLASS}>+ Pievienot</button>
      </form>
      {state?.error && <p role="alert" className="mt-2 text-sm font-semibold text-club-red">{state.error}</p>}
    </div>
  );
}
