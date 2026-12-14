"use client";

import { type FormEvent, useState } from "react";

import {
  ADD_BUTTON_CLASS, CHANGED_ROW_CLASS, type CollectedEditor, DraftFields, DropDraft, RowActions, RowError, RowMarks, useCollectedEditor,
  useEditorKey,
} from "@/components/admin/collected-editor";
import { TextLink } from "@/components/admin/text-link";
import { HelpTip } from "@/components/admin/help-tip";
import { rowField } from "@/lib/admin-batch-fields";
import { TABLE_EFFECTS } from "@/lib/admin-site-effects";
import { teamWithSport } from "@/lib/club-labels";
import { versionOf } from "@/lib/preview/version";

import { savePositionChanges } from "../actions";

// Amati: the person's positions, each a role in a team or in the whole club ("Klubs"). One role per team: it is
// changed in its row, and a team already taken cannot be chosen again; club posts may be several. Inactive teams are
// history, so the team choice hides them unless "rādīt visus" is ticked. Changes are collected and saved together.

type Position = { id: number; roleId: number; roleName: string; teamId: number | null; teamName: string | null; teamIsActive: boolean | null; version: string };
type Role = { id: number; name: string };
type TeamOption = { id: number; name: string; sportId: number; sportName: string; isActive: boolean };
type Props = { staffId: number; positions: Position[]; roles: Role[]; teams: TeamOption[] };

const FIELD_CLASS = "mt-1.5 w-full rounded-lg border border-slate-200 px-3 py-2 text-sm text-club-navy outline-none focus:border-club-red";

const keyOf = (position: { id: number }) => `p${position.id}`;
const teamLabel = (position: Position) => position.teamName ?? "Klubs";

export function PositionsEditor(props: Props) {
  const { key, reload } = useEditorKey(versionOf(props.positions.map((position) => [position.id, position.version])));
  return <Editor key={key} {...props} reload={reload} />;
}

function Editor({ staffId, positions, roles, teams, reload }: Props & { reload: () => void }) {
  const editor = useCollectedEditor({
    formId: "positions-save",
    action: savePositionChanges.bind(null, staffId),
    title: "Saglabāt izmaiņas amatos?",
    siteEffects: [TABLE_EFFECTS.positions],
    reload,
  });
  // Roles picked in the rows, so the lists below know what is held after the save.
  const [picked, setPicked] = useState<Record<string, number>>({});
  const kept = positions.filter((position) => !editor.isRemoved(keyOf(position)))
    .map((position) => ({ key: keyOf(position), teamId: position.teamId, roleId: picked[keyOf(position)] ?? position.roleId }));
  const held = [
    ...kept,
    ...editor.drafts.map((draft) => ({ key: draft.key, teamId: draft.values.teamId ? Number(draft.values.teamId) : null, roleId: Number(draft.values.roleId) })),
  ];
  const rowEditor = {
    ...editor,
    undoRow: (key: string) => {
      editor.undoRow(key);
      setPicked((current) => Object.fromEntries(Object.entries(current).filter(([rowKey]) => rowKey !== key)));
    },
  };

  return (
    <div className="flex max-w-2xl flex-col gap-6">
      {/* Outside the table head, which phones do not show. */}
      <p className="-mb-4 flex items-center justify-end gap-1 text-xs text-slate-500">Amati <HelpTip topic="staff.positions" label="Amati" /></p>
      <table className="w-full overflow-hidden rounded-xl bg-white text-left text-sm shadow-sm max-sm:block">
        <thead>
          <tr className="border-b border-slate-200 text-slate-400 max-sm:hidden">
            <th className="p-4 font-semibold">Komanda</th>
            <th className="p-4 font-semibold">Loma</th>
            <th className="p-4" />
          </tr>
        </thead>
        <tbody className="max-sm:block">
          {positions.map((position) => (
            <Row
              key={position.id}
              position={position}
              roles={roles}
              editor={rowEditor}
              value={picked[keyOf(position)] ?? position.roleId}
              onPick={(roleId) => setPicked((current) => ({ ...current, [keyOf(position)]: roleId }))}
              takenRoles={new Set(held.filter((other) => other.key !== keyOf(position) && other.teamId === position.teamId).map((other) => other.roleId))}
            />
          ))}
          {editor.drafts.map((draft) => (
            <tr key={draft.key} data-row-label={`+ ${draft.label}`} className={`${ROW_CLASS} ${CHANGED_ROW_CLASS}`}>
              <td className="p-4 font-semibold text-club-navy max-sm:w-full max-sm:pb-0">+ {draft.label}</td>
              <td className="p-4 text-club-navy max-sm:w-full max-sm:pb-0">
                {draft.summary}
                <DraftFields editor={editor} draft={draft} />
                <RowError editor={editor} rowKey={draft.key} />
              </td>
              <td className="p-4 text-right"><DropDraft editor={editor} draft={draft} /></td>
            </tr>
          ))}
          {positions.length === 0 && editor.drafts.length === 0 && (
            <tr>
              <td colSpan={3} className="p-8 text-center text-slate-400">Amatu vēl nav; bez amata profilā loma netiek rādīta.</td>
            </tr>
          )}
        </tbody>
      </table>

      <NewPosition editor={editor} roles={roles} teams={teams} held={held} />
      {editor.saveBar}
      {editor.dialog}
    </div>
  );
}

// On a phone the columns do not fit: a row stands as a block, so the role's name is not cut.
const ROW_CLASS = "border-b border-slate-100 last:border-0 max-sm:flex max-sm:flex-wrap max-sm:items-start";

function Row({ position, roles, editor, value, onPick, takenRoles }: {
  position: Position;
  roles: Role[];
  editor: CollectedEditor;
  value: number;
  onPick: (roleId: number) => void;
  takenRoles: Set<number>;
}) {
  const key = keyOf(position);
  const team = teamLabel(position);
  const label = `${team} — ${position.roleName}`;
  const isRemoved = editor.isRemoved(key);
  return (
    <tr data-row-label={label} className={`${ROW_CLASS} ${editor.isChanged(key) ? CHANGED_ROW_CLASS : ""}`}>
      <td className={`p-4 font-semibold text-club-navy max-sm:w-full max-sm:pb-0 ${isRemoved ? "line-through" : ""}`}>
        {position.teamId === null ? team : <TextLink href={`/admin/komandas/${position.teamId}`}>{team}</TextLink>}
        {position.teamIsActive === false && <span className="ml-2 text-xs font-normal text-slate-400">neaktīva</span>}
      </td>
      <td className="p-4 max-sm:w-full max-sm:pb-0">
        <select form={editor.formId} name={rowField(key, "roleId")} value={value} disabled={isRemoved} onChange={(event) => onPick(Number(event.target.value))} aria-label={`Loma: ${team}`} data-change-label="Loma" className={`${FIELD_CLASS} sm:max-w-60`}>
          {roles.map((role) => <option key={role.id} value={role.id} disabled={takenRoles.has(role.id)}>{role.name}</option>)}
        </select>
        <RowMarks editor={editor} rowKey={key} version={position.version} />
        <RowError editor={editor} rowKey={key} />
      </td>
      <td className="p-4">
        <RowActions editor={editor} rowKey={key} label={label} />
      </td>
    </tr>
  );
}

function NewPosition({ editor, roles, teams, held }: {
  editor: CollectedEditor;
  roles: Role[];
  teams: TeamOption[];
  held: { teamId: number | null; roleId: number }[];
}) {
  // The chosen team decides which roles are already held: club posts only, since a taken team cannot be chosen.
  const [teamId, setTeamId] = useState("");
  const [showAll, setShowAll] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const takenTeams = new Set(held.flatMap((position) => (position.teamId === null ? [] : [position.teamId])));
  const clubRoles = new Set(held.filter((position) => position.teamId === null).map((position) => position.roleId));
  const shownTeams = showAll ? teams : teams.filter((team) => team.isActive);
  const sports = [...new Map(shownTeams.map((team) => [team.sportId, team.sportName])).entries()];

  const add = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const form = event.currentTarget;
    const roleId = String(new FormData(form).get("roleId") ?? "");
    const role = roles.find((candidate) => String(candidate.id) === roleId);
    const team = teams.find((candidate) => String(candidate.id) === teamId);
    if (!role) return setError("Jāizvēlas loma.");
    if (team ? takenTeams.has(team.id) : clubRoles.has(role.id)) return setError("Šāds amats jau ir sarakstā.");
    setError(null);
    editor.addDraft({
      kind: "p",
      label: team ? teamWithSport(team.name, team.sportName) : "Klubs",
      summary: role.name,
      values: { roleId, teamId },
    });
    form.reset();
    setTeamId("");
  };

  return (
    <form onSubmit={add} className="rounded-xl bg-white p-4 shadow-sm">
      <h2 className="text-sm font-bold text-club-navy">Pievienot amatu</h2>
      <div className="mt-2 flex flex-wrap gap-4">
        <label className="block min-w-48 flex-1 text-sm font-semibold text-club-navy">
          Loma
          <select name="roleId" required defaultValue="" className={FIELD_CLASS}>
            <option value="" disabled>Izvēlies...</option>
            {roles.map((role) => {
              const taken = teamId === "" && clubRoles.has(role.id);
              return <option key={role.id} value={role.id} disabled={taken}>{role.name}{taken ? " — jau ir" : ""}</option>;
            })}
          </select>
        </label>
        <label className="block min-w-48 flex-1 text-sm font-semibold text-club-navy">
          Komanda
          <select name="teamId" value={teamId} onChange={(event) => setTeamId(event.target.value)} className={FIELD_CLASS}>
            <option value="">Klubs (visam klubam)</option>
            {sports.map(([sportId, sportName]) => (
              <optgroup key={sportId} label={sportName}>
                {shownTeams.filter((team) => team.sportId === sportId).map((team) => (
                  <option key={team.id} value={team.id} disabled={takenTeams.has(team.id)}>
                    {teamWithSport(team.name, team.sportName)}{team.isActive ? "" : " (neaktīva)"}{takenTeams.has(team.id) ? " — jau ir" : ""}
                  </option>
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
      {error && <p role="alert" className="mt-2 text-sm font-semibold text-club-red">{error}</p>}
      <button type="submit" disabled={editor.pending} className={`mt-4 ${ADD_BUTTON_CLASS}`}>+ Pievienot sarakstam</button>
    </form>
  );
}
