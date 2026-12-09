"use client";

import { useActionState, useState } from "react";

import { useUnsavedChangesGuard } from "@/components/admin/unsaved-changes";

import { updateEntry } from "../../actions";

// Pamati of an entry: its name and the club teams it plays for. Teams are ticked by sport; inactive ones appear with
// "rādīt visus" (a ticked inactive team always shows, so it is never dropped from the form). A team of another sport
// than the championship is allowed (a children's indoor tournament for a team without a futsal roster) and only
// warned about.

type Team = { id: number; name: string; sportId: number; sportName: string; isActive: boolean };

const FIELD_CLASS = "mt-1.5 w-full rounded-lg border border-slate-200 px-3 py-2 text-sm text-club-navy outline-none focus:border-club-red";

export function EntryForm({
  entry, teams, championshipSportId,
}: {
  entry: { id: number; name: string; teamIds: number[] };
  teams: Team[];
  championshipSportId: number;
}) {
  const [state, formAction, pending] = useActionState(updateEntry.bind(null, entry.id), undefined);
  const unsavedFormRef = useUnsavedChangesGuard(pending, state);
  const [checked, setChecked] = useState<Set<number>>(new Set(entry.teamIds));
  const [showAll, setShowAll] = useState(false);

  const shown = teams.filter((team) => showAll || team.isActive || checked.has(team.id));
  const sports = [...new Map(shown.map((team) => [team.sportId, team.sportName])).entries()];
  const otherSport = teams.filter((team) => checked.has(team.id) && team.sportId !== championshipSportId);
  const toggle = (teamId: number) => setChecked((current) => {
    const next = new Set(current);
    if (next.has(teamId)) next.delete(teamId);
    else next.add(teamId);
    return next;
  });

  return (
    <form ref={unsavedFormRef} action={formAction} className="max-w-md">
      <label className="block text-sm font-semibold text-club-navy">
        Nosaukums
        <input type="text" name="name" required defaultValue={entry.name} className={FIELD_CLASS} />
        <span className="mt-1 block text-xs font-normal text-slate-400">Kā organizators raksta mūsu komandu; citas rakstības — variantos.</span>
      </label>

      <fieldset className="mt-5">
        <legend className="text-sm font-semibold text-club-navy">Kluba komandas</legend>
        <p className="mt-1 text-xs text-slate-400">Pieteikuma spēles redzamas visu atzīmēto komandu lapās un kalendāros.</p>
        {sports.map(([sportId, sportName]) => (
          <div key={sportId} className="mt-3">
            <span className="text-xs font-bold uppercase tracking-wide text-slate-400">{sportName}</span>
            <div className="mt-1 flex flex-wrap gap-x-5 gap-y-1.5">
              {shown.filter((team) => team.sportId === sportId).map((team) => (
                <label key={team.id} className="flex items-center gap-2 text-sm text-club-navy">
                  <input type="checkbox" name="teamIds" value={team.id} checked={checked.has(team.id)} onChange={() => toggle(team.id)} />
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
      {otherSport.length > 0 && (
        <p role="status" className="mt-3 rounded-lg bg-club-red/10 px-3 py-2 text-sm text-club-red">
          Uzmanību: {otherSport.map((team) => `${team.name} (${team.sportName})`).join(", ")} — cits sporta veids nekā čempionātam. Saglabāt var.
        </p>
      )}

      {state?.error && <p className="mt-3 text-sm font-semibold text-club-red">{state.error}</p>}
      {state?.message && <p role="status" className="mt-3 text-sm font-semibold text-club-navy">{state.message}</p>}

      <button
        type="submit"
        disabled={pending}
        className="mt-6 rounded-lg bg-club-red px-4 py-2 text-sm font-semibold text-white transition hover:bg-club-red-dark disabled:opacity-50"
      >
        {pending ? "Saglabā..." : "Saglabāt"}
      </button>
    </form>
  );
}
