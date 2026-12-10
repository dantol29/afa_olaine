"use client";

import { useState, type ReactNode } from "react";

import { ENTRY_WITHOUT_TEAM_WARNING } from "@/lib/admin-entry-texts";

// The club teams an entry plays for, wherever an entry is given them. Teams are ticked by sport; inactive ones appear
// with "rādīt visus" (a ticked inactive team always shows, so it is never dropped from the form). No team, or a team
// of another sport than the championship (a children's indoor tournament for a team without a futsal roster), is
// allowed and only warned about.

export type TeamCheckOption = { id: number; name: string; sportId: number; sportName: string; isActive: boolean };

export function TeamChecks({ teams, checked, onToggle, championshipSportId, help }: {
  teams: TeamCheckOption[];
  checked: ReadonlySet<number>;
  onToggle: (teamId: number) => void;
  championshipSportId: number;
  /** The «?» beside the heading. */
  help?: ReactNode;
}) {
  const [showAll, setShowAll] = useState(false);
  const shown = teams.filter((team) => showAll || team.isActive || checked.has(team.id));
  const sports = [...new Map(shown.map((team) => [team.sportId, team.sportName])).entries()];
  const otherSport = teams.filter((team) => checked.has(team.id) && team.sportId !== championshipSportId);

  return (
    <>
      <fieldset className="mt-5">
        <legend className="text-sm font-semibold text-club-navy">Kluba komandas {help}</legend>
        <p className="mt-1 text-xs text-slate-400">Pieteikuma spēles būs visu atzīmēto komandu izvēlē spēļu un kalendāra lapās un to .ics kalendāros.</p>
        {sports.map(([sportId, sportName]) => (
          <div key={sportId} className="mt-3">
            <span className="text-xs font-bold uppercase tracking-wide text-slate-400">{sportName}</span>
            <div className="mt-1 flex flex-wrap gap-x-5 gap-y-1.5">
              {shown.filter((team) => team.sportId === sportId).map((team) => (
                <label key={team.id} className="flex items-center gap-2 text-sm text-club-navy">
                  <input type="checkbox" name="teamIds" value={team.id} checked={checked.has(team.id)} onChange={() => onToggle(team.id)} />
                  {team.name}
                  {!team.isActive && <span className="text-xs text-slate-400">(neaktīva)</span>}
                </label>
              ))}
            </div>
          </div>
        ))}
        <label className="mt-3 flex items-center gap-2 text-xs text-slate-500">
          <input type="checkbox" checked={showAll} onChange={(event) => setShowAll(event.target.checked)} />
          Rādīt visus (arī neaktīvās komandas)
        </label>
      </fieldset>
      {checked.size === 0 && (
        <p role="status" className="mt-3 rounded-lg bg-club-red/10 px-3 py-2 text-sm text-club-red">Uzmanību: {ENTRY_WITHOUT_TEAM_WARNING} Saglabāt var.</p>
      )}
      {otherSport.length > 0 && (
        <p role="status" className="mt-3 rounded-lg bg-club-red/10 px-3 py-2 text-sm text-club-red">
          Uzmanību: {otherSport.map((team) => `${team.name} (${team.sportName})`).join(", ")} — cits sporta veids nekā čempionātam. Saglabāt var.
        </p>
      )}
    </>
  );
}

/** The ticked teams as a set with the toggle its boxes call. */
export function useTeamChecks(initial: readonly number[]) {
  const [checked, setChecked] = useState<ReadonlySet<number>>(new Set(initial));
  const toggle = (teamId: number) => setChecked((current) => {
    const next = new Set(current);
    if (next.has(teamId)) next.delete(teamId);
    else next.add(teamId);
    return next;
  });
  return { checked, toggle };
}
