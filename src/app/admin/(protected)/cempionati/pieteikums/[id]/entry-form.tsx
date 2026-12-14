"use client";

import { useConfirmedForm } from "@/components/admin/confirmed-form";
import { MainChangeWarning } from "@/components/admin/main-change-warning";
import { SaveButton } from "@/components/admin/save-button";
import { type TeamCheckOption, TeamChecks, useTeamChecks } from "@/components/admin/team-checks";
import { HelpTip } from "@/components/admin/help-tip";
import { ENTRY_WITHOUT_TEAM_WARNING } from "@/lib/admin-entry-texts";
import { siteEffectLines } from "@/lib/admin-site-effects";
import type { MainChange } from "@/lib/rules/home-championship";

import { updateEntry } from "../../actions";

// Pamati of an entry: its name and the club teams it plays for (components/admin/team-checks.tsx).

const FIELD_CLASS = "mt-1.5 w-full rounded-lg border border-slate-200 px-3 py-2 text-sm text-club-navy outline-none focus:border-club-red";

export function EntryForm({
  entry, teams, championshipSportId, mainIfUnlinked,
}: {
  entry: { id: number; name: string; teamIds: number[] };
  teams: TeamCheckOption[];
  championshipSportId: number;
  /** The homepage's main championship if the main team were taken off this entry; null when nothing would change. */
  mainIfUnlinked: { teamId: number; change: MainChange } | null;
}) {
  const { checked, toggle } = useTeamChecks(entry.teamIds);
  const { formRef, onSubmit, saveButton, state, dialog } = useConfirmedForm(updateEntry.bind(null, entry.id), {
    mode: "edit",
    title: `Saglabāt pieteikumu „${entry.name}”?`,
    effects: (changes) => siteEffectLines("entry", changes),
    // Read when the window opens, after the ticks below were last drawn.
    extra: () => (
      <>
        {checked.size === 0 && <p className="font-semibold text-club-red">Uzmanību: {ENTRY_WITHOUT_TEAM_WARNING}</p>}
        {mainIfUnlinked && !checked.has(mainIfUnlinked.teamId) && <MainChangeWarning change={mainIfUnlinked.change} />}
      </>
    ),
  });
  return (
    <form ref={formRef} onSubmit={onSubmit} className="max-w-md">
      <label className="block text-sm font-semibold text-club-navy">
        <span className="whitespace-nowrap">Nosaukums <HelpTip topic="entry.name" label="Nosaukums" /></span>
        <input type="text" name="name" required defaultValue={entry.name} className={FIELD_CLASS} />
        <span className="mt-1 block text-xs font-normal text-slate-400">Kā organizators raksta mūsu komandu; citas rakstības — variantos.</span>
      </label>

      <TeamChecks teams={teams} checked={checked} onToggle={toggle} championshipSportId={championshipSportId} help={<HelpTip topic="entry.teams" label="Kluba komandas" />} />

      {state?.error && <p className="mt-3 text-sm font-semibold text-club-red">{state.error}</p>}

      <SaveButton label="Saglabāt" {...saveButton} className="mt-6" />
      {dialog}
    </form>
  );
}
