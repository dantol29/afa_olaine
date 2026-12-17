"use client";

import { useRef, useState } from "react";

import { QUIET_BUTTON } from "@/components/admin/admin-dialog";
import { useAdminForm } from "@/components/admin/admin-form";
import { ConfirmDialog } from "@/components/admin/confirm-dialog";
import { useConfirmStep } from "@/components/admin/confirmed-action";
import { HelpTip } from "@/components/admin/help-tip";
import { TABLE_EFFECTS } from "@/lib/admin-site-effects";

import { addEntryPlayersToTeam } from "../../actions";

// Pieteikums: the players marked "viesis" are in the entry but in no roster of its linked teams for the season. This
// section puts the ticked ones into one linked team's roster for that season (the rows of the team's own tab). The
// admin does not remember past rosters, so each player comes with the facts to tell the club's own from those who
// came to a game or two: games in this entry, and "jau komandā" (some team's roster already has them). The ticks start
// from a limit of games typed on the screen, not fixed in the server. Players who are not from the club never start
// ticked: they were added as guests of an opponent.

export type TeamGuest = {
  id: number; name: string; birthdate: string; isExternal: boolean; isHidden: boolean; games: number; isKnown: boolean;
};
/** minBirthYear: the earliest birth year the team's age allows that season; null for a team with no age in its name. */
export type TeamChoice = { id: number; name: string; minBirthYear: number | null };

/** The games a player needs in the entry to start ticked; the admin changes it on the screen. */
const DEFAULT_MIN_GAMES = 3;

const FIELD_CLASS = "w-full rounded-lg border border-line-strong px-3 py-2 text-sm text-fg outline-none focus:border-brand";
const LABEL_CLASS = "block text-xs font-semibold text-fg";
const BUTTON_CLASS = "rounded-lg bg-brand text-on-brand px-4 py-2 text-sm font-semibold transition hover:bg-brand-strong disabled:opacity-50";
const badge = "ml-2 rounded bg-field px-1.5 py-0.5 text-xs font-normal text-fg";
const COPY_RULE = "Jaunās rindas ir bez numura, pozīcijas un foto; esošās rindas netiek mainītas.";

/** Latvian: 1, 21, 31… take the singular, but not 11. */
const playersWord = (count: number) => (count % 10 === 1 && count % 100 !== 11 ? "spēlētājs" : "spēlētāji");

const birthYear = (guest: TeamGuest) => Number(guest.birthdate.slice(0, 4));
const isTooOld = (guest: TeamGuest, minYear: number | null) => minYear !== null && birthYear(guest) < minYear;
/** Never ticked by the program: not from the club, or older than the team's age allows (the admin may still tick by hand). */
const isHeldBack = (guest: TeamGuest, minYear: number | null) => guest.isExternal || isTooOld(guest, minYear);

/** The players who start ticked: enough games, or already in some team's roster; never one held back. */
function startingTicks(guests: TeamGuest[], minGames: number | null, alsoKnown: boolean, minYear: number | null): Set<number> {
  return new Set(guests
    .filter((guest) => !isHeldBack(guest, minYear) && ((minGames !== null && guest.games >= minGames) || (alsoKnown && guest.isKnown)))
    .map((guest) => guest.id));
}

export function AddToTeamRoster({ entryId, seasonName, guests, teams }: {
  entryId: number; seasonName: string; guests: TeamGuest[]; teams: TeamChoice[];
}) {
  const { state, send, pending } = useAdminForm(addEntryPlayersToTeam.bind(null, entryId));
  const step = useConfirmStep<true>(pending, state?.error);
  const [expanded, setExpanded] = useState(false);
  const [teamId, setTeamId] = useState(teams[0]?.id ?? 0);
  const [minGames, setMinGames] = useState(String(DEFAULT_MIN_GAMES));
  const [alsoKnown, setAlsoKnown] = useState(true);
  const [ticked, setTicked] = useState<Set<number>>(() => startingTicks(guests, DEFAULT_MIN_GAMES, true, teams[0]?.minBirthYear ?? null));
  const formRef = useRef<HTMLFormElement>(null);

  if (guests.length === 0 || teams.length === 0) return null;

  const team = teams.find((candidate) => candidate.id === teamId);
  const minYear = team?.minBirthYear ?? null;
  const retick = (nextMin: string, nextKnown: boolean, nextTeamId = teamId) => {
    const parsed = nextMin.trim() === "" || !Number.isFinite(Number(nextMin)) ? null : Math.max(0, Math.ceil(Number(nextMin)));
    setTicked(startingTicks(guests, parsed, nextKnown, teams.find((candidate) => candidate.id === nextTeamId)?.minBirthYear ?? null));
  };
  const toggle = (id: number) => setTicked((current) => {
    const next = new Set(current);
    if (!next.delete(id)) next.add(id);
    return next;
  });
  // The saved players leave the list but their ticks stay in the state: only those still listed count.
  const tickedCount = guests.filter((guest) => ticked.has(guest.id)).length;
  const teamName = team?.name ?? "";
  const confirm = () => { if (formRef.current) send(formRef.current); };

  return (
    <section className="mb-4 rounded-xl bg-surface shadow-sm">
      <div className="p-4">
        <div className="flex items-start gap-1">
          <p className="text-sm text-fg">
            <span className="font-semibold">{guests.length} {playersWord(guests.length)}</span> ir pieteikumā, bet nav nevienas saistītās komandas sastāvā {seasonName} sezonai (atzīme „viesis”).
          </p>
          <HelpTip topic="entry.addToTeam" label="Pievienot komandas sastāvam" />
        </div>
        {!expanded && <button type="button" onClick={() => setExpanded(true)} className={`mt-3 ${QUIET_BUTTON}`}>Pievienot komandas sastāvam…</button>}
      </div>
      {expanded && (
        <form ref={formRef} onSubmit={(event) => { event.preventDefault(); if (tickedCount > 0) step.ask(true); }}>
          <div className="flex flex-wrap items-end gap-3 px-4 pb-4">
            <label className={`${LABEL_CLASS} w-56`}>
              Komanda
              <select name="teamId" value={teamId} onChange={(event) => { setTeamId(Number(event.target.value)); retick(minGames, alsoKnown, Number(event.target.value)); }} className={`mt-1 ${FIELD_CLASS}`}>
                {teams.map((team) => <option key={team.id} value={team.id}>{team.name}</option>)}
              </select>
            </label>
            <label className={`${LABEL_CLASS} w-44`}>
              Atzīmēt, ja spēles ≥
              <input
                type="number" min={0} step={1} value={minGames}
                onChange={(event) => { setMinGames(event.target.value); retick(event.target.value, alsoKnown); }}
                className={`mt-1 ${FIELD_CLASS}`}
              />
            </label>
            <label className="flex items-center gap-2 pb-2 text-sm text-fg">
              <input type="checkbox" checked={alsoKnown} onChange={(event) => { setAlsoKnown(event.target.checked); retick(minGames, event.target.checked); }} />
              arī tos, kas jau ir kādas komandas sastāvā
            </label>
          </div>
          {minYear !== null && <p className="px-4 pb-3 text-sm text-fg">Vecuma robeža: {minYear} un jaunāki. Vecākos automātiski neatzīmē.</p>}
          <div className="flex items-center gap-3 border-y border-line-strong px-4 py-2 text-xs font-semibold text-fg-subtle">
            <span className="w-4" />
            <span>Spēlētājs</span>
            <span className="ml-auto flex items-center gap-3">
              <button type="button" onClick={() => setTicked(new Set(guests.filter((guest) => !isTooOld(guest, minYear)).map((guest) => guest.id)))} className="underline">atzīmēt visus</button>
              <button type="button" onClick={() => setTicked(new Set())} className="underline">noņemt visus</button>
              <span className="w-24 text-right">Spēles pieteikumā</span>
            </span>
          </div>
          {guests.map((guest) => (
            <label key={guest.id} className="flex items-center gap-3 border-b border-line px-4 py-2 last:border-0">
              <input type="checkbox" name="playerId" value={guest.id} checked={ticked.has(guest.id)} onChange={() => toggle(guest.id)} />
              <span className="min-w-0 text-sm text-fg">
                {guest.name}<span className="ml-2 text-xs text-fg-subtle">{guest.birthdate.slice(0, 4)}</span>
                {guest.isKnown && <span className={badge}>jau komandā</span>}
                {guest.isHidden && <span className={badge}>slēpts</span>}
                {guest.isExternal && <span className={badge}>nav no kluba</span>}
                {isTooOld(guest, minYear) && <span className={badge}>vecāks par {team?.name}</span>}
              </span>
              <span className="ml-auto w-24 shrink-0 text-right text-sm font-semibold text-fg">{guest.games}</span>
            </label>
          ))}
          <div className="flex flex-wrap items-center justify-between gap-3 border-t border-line-strong px-4 py-3">
            <p className="text-sm text-fg">Atzīmēti <span className="font-semibold">{tickedCount}</span> no {guests.length}</p>
            <span className="flex flex-wrap items-center gap-3">
              <button type="button" onClick={() => setExpanded(false)} className={QUIET_BUTTON}>Aizvērt</button>
              <button type="submit" disabled={tickedCount === 0 || pending} className={BUTTON_CLASS}>Pievienot {teamName} sastāvam ({tickedCount})</button>
            </span>
          </div>
        </form>
      )}
      <ConfirmDialog
        {...step.dialogState}
        title="Pievienot komandas sastāvam?"
        confirmLabel={`Pievienot (${tickedCount})`}
        siteEffects={[TABLE_EFFECTS.teamRoster]}
        onConfirm={confirm}
      >
        <p>{tickedCount} {playersWord(tickedCount)} tiks pievienoti komandas „{teamName}” sastāvam {seasonName} sezonai.</p>
        <p>{COPY_RULE}</p>
      </ConfirmDialog>
    </section>
  );
}
