"use client";

import { useRef, useState } from "react";

import { QUIET_BUTTON } from "@/components/admin/admin-dialog";
import { useAdminForm } from "@/components/admin/admin-form";
import { ConfirmDialog } from "@/components/admin/confirm-dialog";
import { useConfirmStep } from "@/components/admin/confirmed-action";
import { HelpTip } from "@/components/admin/help-tip";
import { TABLE_EFFECTS } from "@/lib/admin-site-effects";
import { formatIsoBirthdate } from "@/lib/birthdate";

import { addEntryPlayersToTeam } from "../../actions";

// Pieteikums: the players marked "viesis" are in the entry but in no roster of its linked teams for the season. This
// puts the ticked ones into one linked team's roster for that season (the rows of the team's own tab). Players who
// are not from the club start unticked: they were added as guests of an opponent, not as the club's own.

export type TeamGuest = { id: number; name: string; birthdate: string; isExternal: boolean };
export type TeamChoice = { id: number; name: string };

const FIELD_CLASS = "w-full rounded-lg border border-line-strong px-3 py-2 text-sm text-fg outline-none focus:border-brand";
const LABEL_CLASS = "block text-xs font-semibold text-fg";
const badge = "ml-2 rounded bg-field px-1.5 py-0.5 text-xs font-normal text-fg";
/** Latvian: 1, 21, 31… take the singular, but not 11. */
const playersWord = (count: number) => (count % 10 === 1 && count % 100 !== 11 ? "spēlētājs" : "spēlētāji");
const COPY_RULE = "Spēlētāji tiek pievienoti komandas sastāvam šai sezonai bez numura, pozīcijas un foto; esošās rindas netiek mainītas.";

export function AddToTeamRoster({ entryId, seasonName, guests, teams }: {
  entryId: number; seasonName: string; guests: TeamGuest[]; teams: TeamChoice[];
}) {
  const { state, send, pending } = useAdminForm(addEntryPlayersToTeam.bind(null, entryId));
  const step = useConfirmStep<true>(pending, state?.error);
  const [teamId, setTeamId] = useState(teams[0]?.id ?? 0);
  const [ticked, setTicked] = useState<Set<number>>(new Set());
  const open = () => {
    setTicked(new Set(guests.filter((guest) => !guest.isExternal).map((guest) => guest.id)));
    setTeamId(teams[0]?.id ?? 0);
    step.ask(true);
  };
  const toggle = (id: number) => setTicked((current) => {
    const next = new Set(current);
    if (!next.delete(id)) next.add(id);
    return next;
  });
  const formRef = useRef<HTMLFormElement>(null);
  const confirm = () => { if (formRef.current) send(formRef.current); };

  if (guests.length === 0 || teams.length === 0) return null;
  const teamName = teams.find((team) => team.id === teamId)?.name ?? "";
  return (
    <section className="mb-4 rounded-xl bg-surface p-4 shadow-sm">
      <div className="flex items-start gap-1">
        <p className="text-sm text-fg">
          <span className="font-semibold">{guests.length} {playersWord(guests.length)}</span> ir pieteikumā, bet nav nevienas saistītās komandas sastāvā {seasonName} sezonai (atzīme „viesis”).
        </p>
        <HelpTip topic="entry.addToTeam" label="Pievienot komandas sastāvam" />
      </div>
      <button type="button" onClick={open} className={`mt-3 ${QUIET_BUTTON}`}>Pievienot komandas sastāvam…</button>
      <ConfirmDialog
        {...step.dialogState}
        title="Pievienot komandas sastāvam"
        confirmLabel={`Pievienot (${ticked.size})`}
        confirmDisabled={ticked.size === 0}
        siteEffects={[TABLE_EFFECTS.teamRoster]}
        onConfirm={confirm}
      >
        <form ref={formRef} onSubmit={(event) => event.preventDefault()}>
        <p className="mb-3 text-sm text-fg-muted">{COPY_RULE.replace("šai sezonai", `${seasonName} sezonai`)}</p>
        <label className={LABEL_CLASS}>
          Komanda
          <select name="teamId" value={teamId} onChange={(event) => setTeamId(Number(event.target.value))} className={`mt-1 ${FIELD_CLASS}`}>
            {teams.map((team) => <option key={team.id} value={team.id}>{team.name}</option>)}
          </select>
        </label>
        <p className="mb-1 mt-4 text-xs font-semibold text-fg">Spēlētāji ({ticked.size} no {guests.length}) → {teamName}</p>
        <ul className="max-h-80 overflow-y-auto rounded-lg border border-line-strong">
          {guests.map((guest) => (
            <li key={guest.id} className="border-b border-line last:border-0">
              <label className="flex items-center gap-3 px-3 py-2">
                <input type="checkbox" name="playerId" value={guest.id} checked={ticked.has(guest.id)} onChange={() => toggle(guest.id)} />
                <span className="text-sm text-fg">{guest.name}{guest.isExternal && <span className={badge}>nav no kluba</span>}</span>
                <span className="ml-auto text-xs text-fg-subtle">{formatIsoBirthdate(guest.birthdate)}</span>
              </label>
            </li>
          ))}
        </ul>
        </form>
      </ConfirmDialog>
    </section>
  );
}
