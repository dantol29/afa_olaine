"use client";

import { ArrowDown, ArrowUp } from "lucide-react";
import { type FormEvent, useState } from "react";

import {
  ADD_BUTTON_CLASS, CHANGED_ROW_CLASS, type CollectedEditor, DraftFields, DropDraft, RowActions, RowError, RowMarks, useCollectedEditor,
  useEditorKey,
} from "@/components/admin/collected-editor";
import { HelpTip } from "@/components/admin/help-tip";
import { movedKeys, orderVersion, rowField, shownOrder } from "@/lib/admin-batch-fields";
import { TABLE_EFFECTS } from "@/lib/admin-site-effects";
import { versionOf } from "@/lib/preview/version";

import { saveRoleChanges } from "./actions";

// Vadība → Lomas: roles in display order (the head coach first). Names, numbers, arrows, new roles and deletions are
// collected and saved together; a role still used by positions cannot be deleted.

type Role = { id: number; name: string; sortOrder: number | null; positions: number; version: string };

const FIELD_CLASS = "w-full rounded-lg border border-slate-200 px-3 py-2 text-sm text-club-navy outline-none focus:border-club-red";
const ARROW_CLASS = "flex h-8 w-8 items-center justify-center rounded-lg border border-slate-200 text-club-navy transition hover:bg-club-gray-light disabled:cursor-not-allowed disabled:opacity-30";
const SORT_FIELD = "sortOrder";

// On a phone the four columns do not fit: a row stands as a block, the name across its whole width.
const ROW_CLASS = "border-b border-slate-100 align-top max-sm:flex max-sm:flex-wrap max-sm:items-start";
const WIDE_CELL = "p-3 max-sm:w-full max-sm:pb-0";

const keyOf = (role: { id: number }) => `r${role.id}`;

export function RolesTable({ roles }: { roles: Role[] }) {
  const { key, reload } = useEditorKey(versionOf(roles.map((role) => [role.id, role.version])));
  return <Editor key={key} roles={roles} reload={reload} />;
}

function Editor({ roles, reload }: { roles: Role[]; reload: () => void }) {
  const original = roles.map(keyOf);
  const [moved, setMoved] = useState<string[] | null>(null);
  /** Numbers typed or set by the arrows; the others show what is saved. */
  const [numbers, setNumbers] = useState<Record<string, string>>({});
  const order = shownOrder(moved, original);
  const byKey = new Map(roles.map((role) => [keyOf(role), role]));
  const editor = useCollectedEditor({
    formId: "roles-save",
    action: saveRoleChanges,
    title: "Saglabāt izmaiņas lomās?",
    siteEffects: [TABLE_EFFECTS.roles],
    reload,
    order: { field: SORT_FIELD, changed: moved !== null, version: orderVersion(roles.map((role) => ({ id: role.id, place: role.sortOrder }))) },
  });

  const move = (key: string, direction: "up" | "down") => {
    const next = movedKeys(order, key, direction);
    const isOriginal = next.join() === original.join();
    setMoved(isOriginal ? null : next);
    setNumbers(isOriginal ? {} : Object.fromEntries(next.map((rowKey, index) => [rowKey, String(index + 1)])));
  };
  // One row's place cannot be taken back alone, so "Atsaukt" after a move puts the whole order back.
  const undoOrder = (key: string) => {
    if (moved !== null) {
      setMoved(null);
      setNumbers({});
    } else {
      setNumbers((current) => Object.fromEntries(Object.entries(current).filter(([rowKey]) => rowKey !== key)));
    }
  };
  const rowEditor = { ...editor, undoRow: (key: string) => { editor.undoRow(key); undoOrder(key); } };

  return (
    <div className="flex flex-col gap-6">
      <div>
        {/* Outside the table head, which phones do not show. */}
        <p className="mb-1 flex items-center justify-end gap-1 text-xs text-slate-500">Secība un amati <HelpTip topic="roles.table" label="Secība un amati" /></p>
        <table className="w-full overflow-hidden rounded-xl bg-white text-left text-sm shadow-sm max-sm:block">
          <thead>
            <tr className="border-b border-slate-200 text-slate-400 max-sm:hidden">
              <th className="p-3 font-semibold">Loma</th>
              <th className="p-3 font-semibold">Secība</th>
              <th className="p-3 font-semibold">Amati</th>
              <th className="p-3" />
            </tr>
          </thead>
          <tbody className="max-sm:block">
            {order.map((key, index) => {
              const role = byKey.get(key)!;
              return (
                <Row
                  key={key}
                  role={role}
                  editor={rowEditor}
                  number={numbers[key] ?? String(role.sortOrder ?? "")}
                  onNumber={(value) => setNumbers((current) => ({ ...current, [key]: value }))}
                  onMove={(direction) => move(key, direction)}
                  isFirst={index === 0}
                  isLast={index === order.length - 1}
                />
              );
            })}
            {editor.drafts.map((draft) => (
              <tr key={draft.key} data-row-label={`+ ${draft.label}`} className={`${ROW_CLASS} ${CHANGED_ROW_CLASS}`}>
                <td className={WIDE_CELL}>
                  <span className="font-semibold text-club-navy">+ {draft.values.name}</span>
                  <DraftFields editor={editor} draft={draft} />
                  <RowError editor={editor} rowKey={draft.key} />
                </td>
                <td className="p-3 text-slate-500">{draft.values.sortOrder || "—"}</td>
                <td className="p-3 text-slate-500">jauna</td>
                <td className="p-3 text-right"><DropDraft editor={editor} draft={draft} /></td>
              </tr>
            ))}
            {roles.length === 0 && editor.drafts.length === 0 && (
              <tr>
                <td colSpan={4} className="p-8 text-center text-slate-400">Vēl nav nevienas lomas.</td>
              </tr>
            )}
          </tbody>
        </table>
        <p className="mt-2 text-xs text-slate-400">Lomas bez secības tiek rādītas pēc lomām ar secību, pēc nosaukuma.</p>
      </div>

      <NewRole editor={editor} names={roles.filter((role) => !editor.isRemoved(keyOf(role))).map((role) => role.name)} />
      {editor.saveBar}
      {editor.dialog}
    </div>
  );
}

function Row({ role, editor, number, onNumber, onMove, isFirst, isLast }: {
  role: Role;
  editor: CollectedEditor;
  number: string;
  onNumber: (value: string) => void;
  onMove: (direction: "up" | "down") => void;
  isFirst: boolean;
  isLast: boolean;
}) {
  const key = keyOf(role);
  const isRemoved = editor.isRemoved(key);
  return (
    <tr data-row-label={role.name} className={`${ROW_CLASS} ${editor.isChanged(key) ? CHANGED_ROW_CLASS : ""}`}>
      <td className={WIDE_CELL}>
        <fieldset key={editor.fieldsKey(key)} disabled={isRemoved} className="contents">
          <input form={editor.formId} type="text" name={rowField(key, "name")} required defaultValue={role.name} aria-label="Nosaukums" data-change-label="Nosaukums" className={`${FIELD_CLASS} ${isRemoved ? "line-through" : ""}`} />
        </fieldset>
        <RowMarks editor={editor} rowKey={key} version={role.version} />
        <RowError editor={editor} rowKey={key} />
      </td>
      <td className="w-28 p-3">
        <input form={editor.formId} type="number" name={rowField(key, SORT_FIELD)} step={1} value={number} disabled={isRemoved} onChange={(event) => onNumber(event.target.value)} aria-label="Secība" data-change-label="Secība" className={FIELD_CLASS} />
      </td>
      <td className="p-3 text-slate-500"><span className="sm:hidden">Amati: </span>{role.positions}</td>
      <td className="p-3">
        <RowActions editor={editor} rowKey={key} label={role.name} blocked={role.positions > 0 ? `Nevar dzēst: ir amati (${role.positions})` : null}>
          <button type="button" onClick={() => onMove("up")} disabled={isFirst} aria-label={`Pārvietot "${role.name}" uz augšu`} title="Uz augšu" className={ARROW_CLASS}>
            <ArrowUp className="h-4 w-4" />
          </button>
          <button type="button" onClick={() => onMove("down")} disabled={isLast} aria-label={`Pārvietot "${role.name}" uz leju`} title="Uz leju" className={ARROW_CLASS}>
            <ArrowDown className="h-4 w-4" />
          </button>
        </RowActions>
      </td>
    </tr>
  );
}

function NewRole({ editor, names }: { editor: CollectedEditor; names: string[] }) {
  const [error, setError] = useState<string | null>(null);
  const add = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const form = event.currentTarget;
    const data = new FormData(form);
    const name = String(data.get("name") ?? "").trim();
    const sortOrder = String(data.get("sortOrder") ?? "");
    if (!name) return setError("Nosaukums ir obligāts.");
    if (names.includes(name) || editor.drafts.some((draft) => draft.values.name === name)) return setError("Loma ar šādu nosaukumu jau ir sarakstā.");
    setError(null);
    editor.addDraft({ kind: "r", label: name, summary: sortOrder ? `${name}, secība ${sortOrder}` : name, values: { name, sortOrder } });
    form.reset();
  };
  return (
    <div>
      <form onSubmit={add} className="flex max-w-xl flex-wrap items-end gap-3">
        <label className="block min-w-48 flex-1 text-sm font-semibold text-club-navy">
          Jauna loma
          <input type="text" name="name" required placeholder="Trenera asistents" className={`mt-1.5 ${FIELD_CLASS}`} />
        </label>
        <label className="block w-28 text-sm font-semibold text-club-navy">
          Secība
          <input type="number" name="sortOrder" step={1} className={`mt-1.5 ${FIELD_CLASS}`} />
        </label>
        <button type="submit" disabled={editor.pending} className={ADD_BUTTON_CLASS}>+ Pievienot sarakstam</button>
      </form>
      {error && <p role="alert" className="mt-2 text-sm font-semibold text-club-red">{error}</p>}
    </div>
  );
}
