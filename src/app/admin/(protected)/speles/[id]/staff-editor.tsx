"use client";

import { type FormEvent, useState } from "react";

import {
  ADD_BUTTON_CLASS, CHANGED_ROW_CLASS, type CollectedEditor, DraftFields, DropDraft, RowActions, RowError, RowMarks, useCollectedEditor,
  useEditorKey,
} from "@/components/admin/collected-editor";
import { CountLabel } from "@/components/admin/count-label";
import { TableScroll } from "@/components/admin/table-scroll";
import { TextLink } from "@/components/admin/text-link";
import { HelpTip } from "@/components/admin/help-tip";
import { type Draft, rowField, rowNames } from "@/lib/admin-batch-fields";
import { TABLE_EFFECTS } from "@/lib/admin-site-effects";
import { versionOf } from "@/lib/preview/version";

import { saveGameStaffChanges } from "../actions";

// Spēles → Vadība un tiesneši: the club's people on each of our sides with the role as the protocol writes it (a person
// who is not known yet is typed by name and kept as a hidden staff record), and the referees by name and role. The
// tab's changes are collected and saved together.

type StaffRow = { id: number; staffId: number; name: string; roleText: string | null; version: string };
type RefereeRow = { id: number; name: string; roleText: string | null; version: string };
type Side = { side: "home" | "away"; name: string; rows: StaffRow[] };
type Props = { gameId: number; sides: Side[]; staffChoices: { id: number; name: string }[]; referees: RefereeRow[] };

const FIELD_CLASS = "w-full rounded-lg border border-slate-200 px-2 py-1.5 text-sm text-club-navy outline-none focus:border-club-red";

export function StaffEditor(props: Props) {
  const rows = [...props.sides.flatMap((side) => side.rows), ...props.referees];
  const { key, reload } = useEditorKey(versionOf(rows.map((row) => [row.id, row.version])));
  return <Editor key={key} {...props} reload={reload} />;
}

function Editor({ gameId, sides, staffChoices, referees, reload }: Props & { reload: () => void }) {
  const editor = useCollectedEditor({
    formId: "game-staff-save",
    action: saveGameStaffChanges.bind(null, gameId),
    title: "Saglabāt izmaiņas vadībā un tiesnešos?",
    siteEffects: [TABLE_EFFECTS.protocol],
    reload,
  });
  const refereeDrafts = editor.drafts.filter((draft) => draft.kind === "j");
  const refereeNames = rowNames(referees.map((referee) => ({ id: referee.id, name: `Tiesnesis ${referee.name}`, hint: referee.roleText ?? undefined })));

  return (
    <div className="flex flex-col gap-10">
      {sides.map((side) => {
        const drafts = editor.drafts.filter((draft) => draft.kind === "s" && draft.values.side === side.side);
        const added = new Set([
          ...side.rows.filter((row) => !editor.isRemoved(`s${row.id}`)).map((row) => row.staffId),
          ...drafts.map((draft) => Number(draft.values.staffId)),
        ]);
        return (
          <section key={side.side} aria-labelledby={`staff-${side.side}`}>
            <div className="mb-3 flex items-center gap-1">
              <h2 id={`staff-${side.side}`} className="text-lg font-bold text-club-navy"><CountLabel label={`Vadība: ${side.name}`} count={side.rows.length} /></h2>
              {side.side === sides[0].side && <HelpTip topic="game.staffReferees" label="Vadība un tiesneši" />}
            </div>
            <TableScroll>
              <table className="w-full overflow-hidden rounded-xl bg-white text-left text-sm shadow-sm">
                <tbody>
                  {side.rows.map((row) => (
                    <Row
                      key={row.id}
                      editor={editor}
                      rowKey={`s${row.id}`}
                      label={sides.length > 1 ? `${row.name} (${side.name})` : row.name}
                      name={<TextLink href={`/admin/vadiba/${row.staffId}`}>{row.name}</TextLink>}
                      roleText={row.roleText}
                      version={row.version}
                    />
                  ))}
                  {drafts.map((draft) => <DraftRow key={draft.key} editor={editor} draft={draft} />)}
                  {side.rows.length === 0 && drafts.length === 0 && (
                    <tr>
                      <td colSpan={3} className="p-6 text-center text-slate-400">Vadība nav norādīta.</td>
                    </tr>
                  )}
                </tbody>
              </table>
            </TableScroll>
            <AddStaff editor={editor} side={side.side} staffChoices={staffChoices} added={added} />
          </section>
        );
      })}

      <section aria-labelledby="referees-title">
        <h2 id="referees-title" className="mb-3 text-lg font-bold text-club-navy"><CountLabel label="Tiesneši" count={referees.length} /></h2>
        <TableScroll>
          <table className="w-full overflow-hidden rounded-xl bg-white text-left text-sm shadow-sm">
            <tbody>
              {referees.map((referee) => (
                <Row key={referee.id} editor={editor} rowKey={`j${referee.id}`} label={refereeNames.get(referee.id)!} name={referee.name} roleText={referee.roleText} version={referee.version} />
              ))}
              {refereeDrafts.map((draft) => <DraftRow key={draft.key} editor={editor} draft={draft} />)}
              {referees.length === 0 && refereeDrafts.length === 0 && (
                <tr>
                  <td colSpan={3} className="p-6 text-center text-slate-400">Tiesneši nav norādīti.</td>
                </tr>
              )}
            </tbody>
          </table>
        </TableScroll>
        <AddReferee editor={editor} />
      </section>
      {editor.saveBar}
      {editor.dialog}
    </div>
  );
}

function Row({ editor, rowKey, label, name, roleText, version }: {
  editor: CollectedEditor;
  rowKey: string;
  label: string;
  name: React.ReactNode;
  roleText: string | null;
  version: string;
}) {
  const isRemoved = editor.isRemoved(rowKey);
  return (
    <tr data-row-label={label} className={`border-b border-slate-100 last:border-0 ${editor.isChanged(rowKey) ? CHANGED_ROW_CLASS : ""}`}>
      <td className={`p-3 font-semibold text-club-navy ${isRemoved ? "line-through" : ""}`}>{name}</td>
      <td className="p-3">
        <fieldset key={editor.fieldsKey(rowKey)} disabled={isRemoved} className="contents">
          <input form={editor.formId} type="text" name={rowField(rowKey, "roleText")} defaultValue={roleText ?? ""} placeholder="Loma" aria-label={`Loma: ${label}`} data-change-label="Loma" className={`${FIELD_CLASS} max-w-56`} />
        </fieldset>
        <RowMarks editor={editor} rowKey={rowKey} version={version} />
        <RowError editor={editor} rowKey={rowKey} />
      </td>
      <td className="p-3"><RowActions editor={editor} rowKey={rowKey} label={label} /></td>
    </tr>
  );
}

function DraftRow({ editor, draft }: { editor: CollectedEditor; draft: Draft }) {
  return (
    <tr data-row-label={`+ ${draft.label}`} className={`border-b border-slate-100 last:border-0 ${CHANGED_ROW_CLASS}`}>
      <td className="p-3 font-semibold text-club-navy">+ {draft.label}</td>
      <td className="p-3 text-club-navy">
        {draft.values.roleText || <span className="text-slate-400">bez lomas</span>}
        <DraftFields editor={editor} draft={draft} />
        <RowError editor={editor} rowKey={draft.key} />
      </td>
      <td className="p-3 text-right"><DropDraft editor={editor} draft={draft} /></td>
    </tr>
  );
}

function AddStaff({ editor, side, staffChoices, added }: {
  editor: CollectedEditor;
  side: "home" | "away";
  staffChoices: { id: number; name: string }[];
  added: Set<number>;
}) {
  const [isNew, setIsNew] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const add = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const form = event.currentTarget;
    const data = new FormData(form);
    const roleText = String(data.get("roleText") ?? "").trim();
    const staffId = String(data.get("staffId") ?? "");
    const newName = String(data.get("newName") ?? "").trim();
    const name = isNew ? newName : staffChoices.find((person) => String(person.id) === staffId)?.name;
    if (!name) return setError("Izvēlieties cilvēku vai ierakstiet vārdu.");
    const isListed = isNew
      ? editor.drafts.some((draft) => draft.values.side === side && draft.values.newName === newName)
      : added.has(Number(staffId));
    if (isListed) return setError("Šis cilvēks jau ir sarakstā.");
    setError(null);
    editor.addDraft({
      kind: "s",
      label: name,
      summary: [isNew && "jauns cilvēks (slēpts)", roleText || "bez lomas"].filter(Boolean).join(", "),
      values: { side, roleText, ...(isNew ? { newName } : { staffId }) },
    });
    form.reset();
    setIsNew(false);
  };
  return (
    <form onSubmit={add} className="mt-4 flex flex-wrap items-center gap-2 rounded-xl bg-white p-4 shadow-sm">
      {isNew
        ? <input type="text" name="newName" required placeholder="Vārds Uzvārds" aria-label="Jaunā cilvēka vārds" className={`${FIELD_CLASS} min-w-48 flex-1`} />
        : (
          <select name="staffId" required defaultValue="" aria-label="Cilvēks no vadības saraksta" className={`${FIELD_CLASS} min-w-48 flex-1`}>
            <option value="" disabled>Izvēlies...</option>
            {staffChoices.map((person) => <option key={person.id} value={person.id} disabled={added.has(person.id)}>{person.name}{added.has(person.id) ? " — jau pievienots" : ""}</option>)}
          </select>
        )}
      <input type="text" name="roleText" placeholder="Loma (Galvenais treneris)" aria-label="Loma" className={`${FIELD_CLASS} w-56`} />
      <label className="flex items-center gap-1 text-xs text-club-navy">
        <input type="checkbox" checked={isNew} onChange={(event) => setIsNew(event.target.checked)} /> jauns cilvēks (slēpts)
      </label>
      <button type="submit" disabled={editor.pending} className={ADD_BUTTON_CLASS}>+ Pievienot sarakstam</button>
      {error && <span role="alert" className="text-xs font-semibold text-club-red">{error}</span>}
    </form>
  );
}

function AddReferee({ editor }: { editor: CollectedEditor }) {
  const [error, setError] = useState<string | null>(null);
  const add = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const form = event.currentTarget;
    const data = new FormData(form);
    const name = String(data.get("name") ?? "").trim();
    const roleText = String(data.get("roleText") ?? "").trim();
    if (!name) return setError("Tiesneša vārds ir obligāts.");
    setError(null);
    editor.addDraft({ kind: "j", label: `Tiesnesis ${name}`, summary: roleText || "bez lomas", values: { name, roleText } });
    form.reset();
  };
  return (
    <form onSubmit={add} className="mt-4 flex flex-wrap items-center gap-2 rounded-xl bg-white p-4 shadow-sm">
      <input type="text" name="name" required placeholder="Vārds Uzvārds" aria-label="Tiesneša vārds" className={`${FIELD_CLASS} min-w-48 flex-1`} />
      <input type="text" name="roleText" placeholder="Loma (Galvenais tiesnesis)" aria-label="Loma" className={`${FIELD_CLASS} w-56`} />
      <button type="submit" disabled={editor.pending} className={ADD_BUTTON_CLASS}>+ Pievienot sarakstam</button>
      {error && <span role="alert" className="text-xs font-semibold text-club-red">{error}</span>}
    </form>
  );
}
