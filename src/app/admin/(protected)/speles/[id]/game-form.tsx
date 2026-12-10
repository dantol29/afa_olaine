"use client";

import { useState, useTransition } from "react";
import type { ReactNode } from "react";

import { CONFIRM_ON_CREATE, useConfirmedForm } from "@/components/admin/confirmed-form";
import { SaveButton } from "@/components/admin/save-button";
import { ConfirmDialog } from "@/components/admin/confirm-dialog";
import { NO_ANSWER_TEXT, useConfirmStep } from "@/components/admin/confirmed-action";
import { DisabledReason } from "@/components/admin/disabled-reason";
import { announceSaved } from "@/components/admin/saved-notice";
import { DateField } from "@/components/admin/date-field";
import { SuggestInput } from "@/components/admin/suggest-input";
import { TimeSelect } from "@/components/admin/time-select";
import { VenueLoad } from "@/components/admin/venue-load";
import { HelpTip } from "@/components/admin/help-tip";
import { InternalOnlyNote } from "@/components/admin/internal-only-note";
import { NEW_RECORD_EFFECTS, siteEffectLines } from "@/lib/admin-site-effects";
import { pickVenue } from "@/lib/admin-venue-choice";
import type { GameFormChampionship, loadGameFormChoices } from "@/lib/admin-games-data";
import { PLAYERS_PER_SIDE } from "@/lib/club-labels";
import { gameEnd } from "@/lib/rules/time";

import { createGame, createGameEntry, type GameFormState, updateGame } from "../actions";

// The game's header: the form of a new game and the top of a game's card. The championship comes first, because it
// decides which entries and opponents can play; each side is one of our entries or an opponent. In a friendly
// championship an entry can be made right here. The calculated end is shown grey, the known one is typed beside it.
// The venue's load is shown while typing; a clash is refused on saving, and the window then offers "Saglabāt tik un tā".

type Choices = Awaited<ReturnType<typeof loadGameFormChoices>>;
type SideKind = "entry" | "opponent";

export type GameFormValues = {
  championshipId: number;
  home: { kind: SideKind; id: number };
  away: { kind: SideKind; id: number };
  date: string;
  startTime: string;
  endTime: string;
  venue: string;
  status: string;
  homeScore: number | null;
  awayScore: number | null;
  extraTime: boolean;
  homePenalties: number | null;
  awayPenalties: number | null;
  round: string;
  playersPerSide: number | null;
  periods: number | null;
  periodMinutes: number | null;
  attendance: number | null;
  notes: string;
};

const FIELD_CLASS = "mt-1.5 w-full rounded-lg border border-slate-200 px-3 py-2 text-sm text-club-navy outline-none focus:border-club-red";
// No `w-full` here: it wins over a width beside it, and the two numbers of a score would stand one under the other.
const SCORE_FIELD_CLASS = "w-20 rounded-lg border border-slate-200 px-2 py-2 text-sm text-club-navy outline-none focus:border-club-red";
const SECONDARY_BUTTON_CLASS = "rounded-lg border border-slate-200 px-3 py-1.5 text-xs font-semibold text-club-navy hover:bg-slate-50 disabled:opacity-50";

const STATUS_OPTIONS = [
  { value: "normal", label: "Normāla" },
  { value: "cancelled", label: "Atcelta" },
  { value: "technical", label: "Tehniskais rezultāts" },
  { value: "postponed", label: "Pārcelta" },
] as const;

const EMPTY_VALUES: GameFormValues = {
  championshipId: 0, home: { kind: "entry", id: 0 }, away: { kind: "opponent", id: 0 }, date: "", startTime: "", endTime: "", venue: "",
  status: "normal", homeScore: null, awayScore: null, extraTime: false, homePenalties: null, awayPenalties: null, round: "",
  playersPerSide: null, periods: null, periodMinutes: null, attendance: null, notes: "",
};

const text = (value: number | null) => (value === null ? "" : String(value));

export function GameForm({ choices, game, venueExcludeKey }: {
  choices: Choices;
  /** The saved game; none for a new one. */
  game?: { id: number; values: GameFormValues };
  /** The calendar key of the saved game, so its own place in the venue's load is not counted twice. */
  venueExcludeKey?: string;
}) {
  const initial = game?.values ?? EMPTY_VALUES;
  const { formRef, onSubmit, saveButton, state, dialog } = useConfirmedForm<GameFormState>(game ? updateGame.bind(null, game.id) : createGame, {
    mode: game ? "edit" : "create",
    title: game ? "Saglabāt spēli?" : "Izveidot spēli?",
    effects: game ? (changes) => siteEffectLines("game", changes) : NEW_RECORD_EFFECTS.game,
    // A clash of the venue may be saved anyway; the window holds the form still, so the slot is the refused one.
    retry: (result) => (result?.isClash ? { confirmLabel: "Saglabāt tik un tā", field: ["saveAnyway", "on"] } : null),
    // Only the window offers saving anyway.
    alwaysAsk: true,
  });

  const [showAllChampionships, setShowAllChampionships] = useState(false);
  const [championshipId, setChampionshipId] = useState(initial.championshipId);
  const [home, setHome] = useState(initial.home);
  const [away, setAway] = useState(initial.away);
  const [createdEntries, setCreatedEntries] = useState<{ id: number; name: string; championshipId: number }[]>([]);
  const [date, setDate] = useState(initial.date);
  const [startTime, setStartTime] = useState(initial.startTime);
  const [endTime, setEndTime] = useState(initial.endTime);
  const [venueName, setVenueName] = useState(initial.venue);
  const [periods, setPeriods] = useState(text(initial.periods));
  const [periodMinutes, setPeriodMinutes] = useState(text(initial.periodMinutes));

  const championship = choices.championships.find((candidate) => candidate.id === championshipId) ?? null;
  const championshipOptions = choices.championships.filter((candidate) => showAllChampionships || candidate.isCurrent || candidate.id === championshipId);
  // A refreshed page already holds the entry made here, so it is listed once.
  const entryOptions = [...choices.entries, ...createdEntries.filter((created) => !choices.entries.some((entry) => entry.id === created.id))]
    .filter((entry) => entry.championshipId === championshipId);
  const opponentOptions = choices.opponents.filter((opponent) => championship !== null && opponent.sportId === championship.sportId);
  const venue = pickVenue(choices.venues, venueName);

  const regulation = {
    periods: periods ? Number(periods) : null,
    periodMinutes: periodMinutes ? Number(periodMinutes) : null,
  };
  const slot = { date, startTime, periods: regulation.periods, periodMinutes: regulation.periodMinutes };
  const calculatedEnd = date && startTime ? gameEnd({ ...slot, endTime: null }, championship) : null;
  const plannedEnd = date && startTime ? gameEnd({ ...slot, endTime: endTime || null }, championship) : null;
  const regulationHint = championship?.periods && championship.periodMinutes ? `${championship.periods} × ${championship.periodMinutes} min` : "nav norādīts";

  function changeChampionship(id: number) {
    setChampionshipId(id);
    // Entries and opponents of another championship (or sport) cannot stay.
    setHome((side) => ({ kind: side.kind, id: 0 }));
    setAway((side) => ({ kind: side.kind, id: 0 }));
  }

  return (
    <form ref={formRef} onSubmit={onSubmit} className="max-w-2xl">
      {!game && <h1 className="mb-6 text-2xl font-extrabold text-club-navy">Jauna spēle</h1>}

      <label className="block text-sm font-semibold text-club-navy">
        Čempionāts <HelpTip topic="game.championship" label="Čempionāts" />
        <select name="championshipId" required value={championshipId || ""} onChange={(event) => changeChampionship(Number(event.target.value))} className={FIELD_CLASS}>
          <option value="" disabled>Izvēlies...</option>
          {championshipOptions.map((option) => (
            <option key={option.id} value={option.id}>{option.sportName} · {option.seasonName} · {option.name}{option.isFriendly ? " (draudzības)" : ""}{option.isCurrent ? "" : " — neaktuāls"}</option>
          ))}
        </select>
      </label>
      <label className="mt-2 flex items-center gap-2 text-sm text-club-navy">
        <input type="checkbox" checked={showAllChampionships} onChange={(event) => setShowAllChampionships(event.target.checked)} />
        Rādīt visus čempionātus (arī neaktuālos — vēstures ievadei)
      </label>

      <div className="mt-4 grid gap-4 sm:grid-cols-2">
        <SideField label="Saimnieki" help={<HelpTip topic="game.sides" label="Saimnieki" />} side="home" value={home} onChange={setHome} entries={entryOptions} opponents={opponentOptions} />
        <SideField label="Viesi" help={<HelpTip topic="game.sides" label="Viesi" />} side="away" value={away} onChange={setAway} entries={entryOptions} opponents={opponentOptions} />
      </div>
      {championship?.isFriendly && (
        <NewEntry championship={championship} teams={choices.teams} onCreated={(entry) => {
          setCreatedEntries((current) => [...current, { ...entry, championshipId }]);
          // The new entry takes the first of our sides that has none yet.
          if (home.kind === "entry" && !home.id) setHome({ kind: "entry", id: entry.id });
          else if (away.kind === "entry" && !away.id) setAway({ kind: "entry", id: entry.id });
        }} />
      )}

      <div className="mt-4 grid gap-4 sm:grid-cols-2">
        <DateField name="date" label="Datums" help={<HelpTip topic="game.dateTime" label="Datums" />} required value={date} onChange={setDate} />
        <TimeSelect name="startTime" label="Sākuma laiks" value={startTime} onChange={setStartTime} />
      </div>

      <SuggestInput name="venue" label="Vieta" help={<HelpTip topic="game.venue" label="Vieta" />} required value={venueName} onChange={setVenueName} options={choices.venues.map((option) => option.name)} className="mt-4" />
      {venueName.trim() && !venue && <p className="mt-1 text-xs text-slate-500">Jauna vieta: saglabājot tā tiks pievienota vietu sarakstam.</p>}
      <VenueLoad
        planned={{
          kind: "game", location: venue?.name ?? venueName, venueId: venue?.id ?? null, date, startTime,
          endTime: plannedEnd?.time ?? "", endDate: plannedEnd && plannedEnd.date !== date ? plannedEnd.date : undefined,
        }}
        excludeKey={venueExcludeKey}
      />

      <div className="mt-4 rounded-lg border border-slate-200 p-3">
        <div className="flex flex-wrap items-end gap-4">
          <TimeSelect name="endTime" label="Faktiskās beigas (nav obligāts)" help={<HelpTip topic="game.endTime" label="Faktiskās beigas" />} value={endTime} onChange={setEndTime} required={false} />
          <button type="button" onClick={() => setEndTime("")} disabled={!endTime} className={SECONDARY_BUTTON_CLASS}>Notīrīt</button>
        </div>
        <p className="mt-2 text-xs text-slate-400">
          Aprēķinātās beigas: <span className="tabular-nums">{calculatedEnd ? (calculatedEnd.date === date ? calculatedEnd.time : `${calculatedEnd.date} ${calculatedEnd.time}`) : "—"}</span>.
          Kalendārā un vietas noslodzē tiek ņemtas faktiskās beigas, ja tās ir norādītas.
        </p>
      </div>

      <label className="mt-4 block text-sm font-semibold text-club-navy sm:max-w-[calc(50%-0.5rem)]">
        Stāvoklis <HelpTip topic="game.status" label="Stāvoklis" />
        <select name="status" defaultValue={initial.status} className={FIELD_CLASS}>
          {STATUS_OPTIONS.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}
        </select>
      </label>

      <fieldset className="mt-4">
        <legend className="text-sm font-semibold text-club-navy">Rezultāts <HelpTip topic="game.result" label="Rezultāts" /></legend>
        <div className="mt-1.5 flex flex-wrap items-center gap-2">
          <input type="number" name="homeScore" min={0} step={1} defaultValue={text(initial.homeScore)} aria-label="Saimnieku vārti" className={SCORE_FIELD_CLASS} />
          <span aria-hidden="true">:</span>
          <input type="number" name="awayScore" min={0} step={1} defaultValue={text(initial.awayScore)} aria-label="Viesu vārti" className={SCORE_FIELD_CLASS} />
        </div>
        <p className="mt-1 text-xs text-slate-400">Rezultāts ietver papildlaiku; tukšs — spēle bez rezultāta (piemēram, bērnu spēle).</p>
      </fieldset>

      <fieldset className="mt-4">
        <legend className="text-sm font-semibold text-club-navy">Formāts un reglaments (tukšs — kā čempionātam: {regulationHint}) <HelpTip topic="game.format" label="Formāts un reglaments" /></legend>
        <div className="mt-1.5 flex flex-wrap gap-4">
          {[null, ...PLAYERS_PER_SIDE].map((value) => (
            <label key={value ?? "none"} className="flex items-center gap-2 text-sm text-club-navy">
              <input type="radio" name="playersPerSide" data-change-label="Spēlētāju skaits" value={value ?? ""} defaultChecked={initial.playersPerSide === value} />
              {value ?? "kā čempionātam"}
            </label>
          ))}
        </div>
        <div className="mt-2 flex gap-3">
          <label className="block flex-1 text-sm font-semibold text-club-navy">
            Puslaiki
            <input type="number" name="periods" min={1} step={1} value={periods} onChange={(event) => setPeriods(event.target.value)} className={FIELD_CLASS} />
          </label>
          <label className="block flex-1 text-sm font-semibold text-club-navy">
            Minūtes puslaikā
            <input type="number" name="periodMinutes" min={1} step={1} value={periodMinutes} onChange={(event) => setPeriodMinutes(event.target.value)} className={FIELD_CLASS} />
          </label>
        </div>
      </fieldset>

      {/* Everything the public site never shows sits together under one note. */}
      <fieldset className="mt-6 min-w-0 rounded-lg border border-slate-200 p-3">
        <legend className="px-1 text-sm font-semibold text-club-navy">Papildu ziņas</legend>
        <InternalOnlyNote>šos laukus (arī «Spēlētāju skaits» augstāk) mājaslapa un kalendāri nerāda.</InternalOnlyNote>
        <div className="mt-3 grid gap-4 sm:grid-cols-2">
          <label className="block text-sm font-semibold text-club-navy">
            Kārta <HelpTip topic="game.round" label="Kārta" />
            <input type="text" name="round" defaultValue={initial.round} placeholder="5. kārta" className={FIELD_CLASS} />
          </label>
          <label className="block text-sm font-semibold text-club-navy">
            Skatītāji <HelpTip topic="game.attendance" label="Skatītāji" />
            <input type="number" name="attendance" min={0} step={1} defaultValue={text(initial.attendance)} className={FIELD_CLASS} />
          </label>
        </div>
        <label className="mt-3 flex items-center gap-2 text-sm text-club-navy">
          <input type="checkbox" name="extraTime" defaultChecked={initial.extraTime} />
          Bija papildlaiks
        </label>
        <div className="mt-3 flex flex-wrap items-center gap-2 text-sm text-club-navy">
          Pēcspēles sitieni:
          <input type="number" name="homePenalties" min={0} step={1} defaultValue={text(initial.homePenalties)} aria-label="Saimnieku pēcspēles sitieni" className={SCORE_FIELD_CLASS} />
          <span aria-hidden="true">:</span>
          <input type="number" name="awayPenalties" min={0} step={1} defaultValue={text(initial.awayPenalties)} aria-label="Viesu pēcspēles sitieni" className={SCORE_FIELD_CLASS} />
        </div>
        <label className="mt-3 block text-sm font-semibold text-club-navy">
          Piezīme (nav obligāts) <HelpTip topic="game.notes" label="Piezīme" />
          <textarea name="notes" rows={2} defaultValue={initial.notes} className={FIELD_CLASS} />
        </label>
      </fieldset>

      {state?.error && <p role="alert" className="mt-3 text-sm font-semibold text-club-red">{state.error}</p>}

      <SaveButton label={game ? "Saglabāt" : "Izveidot spēli"} {...saveButton} className="mt-6" />
      {dialog}
    </form>
  );
}

/** One side: our entry of the championship or an opponent of its sport. */
function SideField({ label, help, side, value, onChange, entries, opponents }: {
  label: string;
  help?: ReactNode;
  side: "home" | "away";
  value: { kind: SideKind; id: number };
  onChange: (value: { kind: SideKind; id: number }) => void;
  entries: { id: number; name: string }[];
  opponents: { id: number; name: string }[];
}) {
  const options = value.kind === "entry" ? entries : opponents;
  return (
    <fieldset>
      <legend className="text-sm font-semibold text-club-navy">{label} {help}</legend>
      <div className="mt-1.5 flex gap-4">
        {([["entry", "mūsu pieteikums"], ["opponent", "pretinieks"]] as const).map(([kind, kindLabel]) => (
          <label key={kind} className="flex items-center gap-2 text-sm text-club-navy">
            <input type="radio" name={`${side}Kind`} data-change-label={`${label}: veids`} value={kind} checked={value.kind === kind} onChange={() => onChange({ kind, id: 0 })} />
            {kindLabel}
          </label>
        ))}
      </div>
      <select
        name={value.kind === "entry" ? `${side}EntryId` : `${side}OpponentId`}
        data-change-key={`${side}Side`}
        data-change-label={label}
        required
        aria-label={`${label}: ${value.kind === "entry" ? "pieteikums" : "pretinieks"}`}
        value={value.id || ""}
        onChange={(event) => onChange({ kind: value.kind, id: Number(event.target.value) })}
        className={FIELD_CLASS}
      >
        <option value="" disabled>Izvēlies...</option>
        {options.map((option) => <option key={option.id} value={option.id}>{option.name}</option>)}
      </select>
    </fieldset>
  );
}

/** "Izveidot pieteikumu": an entry of the friendly championship made without leaving the form. Its fields have no
 *  names, so they never travel with the game; the button sends them on their own. */
function NewEntry({ championship, teams, onCreated }: {
  championship: GameFormChampionship;
  teams: Choices["teams"];
  onCreated: (entry: { id: number; name: string }) => void;
}) {
  const [isOpen, setIsOpen] = useState(false);
  const [name, setName] = useState("");
  const [teamIds, setTeamIds] = useState<number[]>([]);
  const [showAllTeams, setShowAllTeams] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pending, startCreating] = useTransition();
  const step = useConfirmStep<true>(pending, error);
  const sportTeams = teams.filter((team) => team.sportId === championship.sportId && (showAllTeams || team.isActive || teamIds.includes(team.id)));

  function create() {
    const values = new FormData();
    values.set("name", name);
    for (const id of teamIds) values.append("teamIds", String(id));
    setError(null);
    startCreating(async () => {
      const result = await createGameEntry(championship.id, values).catch(() => ({ error: NO_ANSWER_TEXT }));
      if ("error" in result) {
        setError(result.error);
        return;
      }
      announceSaved("Pieteikums izveidots.");
      setName("");
      setTeamIds([]);
      setIsOpen(false);
      onCreated(result.ok);
    });
  }

  if (!isOpen) {
    return (
      <div className="mt-3 flex items-center gap-1">
        <button type="button" onClick={() => setIsOpen(true)} className={SECONDARY_BUTTON_CLASS}>Izveidot pieteikumu</button>
        <HelpTip topic="game.newEntry" label="Izveidot pieteikumu" />
      </div>
    );
  }
  return (
    <div className="mt-3 rounded-lg border border-slate-200 p-3">
      <p className="text-sm font-semibold text-club-navy">Jauns pieteikums čempionātā „{championship.name}”</p>
      <label className="mt-2 block text-sm font-semibold text-club-navy">
        Nosaukums
        <input type="text" value={name} onChange={(event) => setName(event.target.value)} placeholder="AFA Olaine U15" className={FIELD_CLASS} />
      </label>
      <fieldset className="mt-2">
        <legend className="text-sm font-semibold text-club-navy">Saistītās komandas</legend>
        <div className="mt-1.5 flex flex-wrap gap-x-4 gap-y-1.5">
          {sportTeams.map((team) => (
            <label key={team.id} className="flex items-center gap-2 text-sm text-club-navy">
              <input
                type="checkbox"
                checked={teamIds.includes(team.id)}
                onChange={(event) => setTeamIds((current) => (event.target.checked ? [...current, team.id] : current.filter((id) => id !== team.id)))}
              />
              {team.name}{team.isActive ? "" : " (nedarbojas)"}
            </label>
          ))}
        </div>
        <label className="mt-2 flex items-center gap-2 text-xs text-slate-500">
          <input type="checkbox" checked={showAllTeams} onChange={(event) => setShowAllTeams(event.target.checked)} />
          Rādīt visas komandas
        </label>
      </fieldset>
      {error && <p role="alert" className="mt-2 text-sm font-semibold text-club-red">{error}</p>}
      <div className="mt-3 flex flex-wrap items-center gap-2">
        <button type="button" onClick={() => (CONFIRM_ON_CREATE ? step.ask(true) : create())} disabled={pending || !name.trim()} className={SECONDARY_BUTTON_CLASS}>
          {pending ? "Veido..." : "Izveidot"}
        </button>
        <button type="button" onClick={() => setIsOpen(false)} className={SECONDARY_BUTTON_CLASS}>Aizvērt</button>
        <DisabledReason text={!name.trim() && "Vispirms ierakstiet nosaukumu"} />
      </div>
      <ConfirmDialog
        {...step.dialogState}
        title={`Izveidot pieteikumu „${name.trim()}” čempionātā „${championship.name}”?`}
        confirmLabel="Izveidot"
        onConfirm={create}
      >
        <p>Tas tiek saglabāts uzreiz, arī ja spēli nesaglabāsiet.</p>
        <p>Komandas: {teams.filter((team) => teamIds.includes(team.id)).map((team) => team.name).join(", ") || "neviena"}.</p>
      </ConfirmDialog>
    </div>
  );
}
