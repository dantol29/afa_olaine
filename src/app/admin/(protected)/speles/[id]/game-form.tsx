"use client";

import { useEffect, useState, useTransition } from "react";
import type { ReactNode } from "react";

import { CONFIRM_ON_CREATE, useConfirmedForm } from "@/components/admin/confirmed-form";
import { CopyFormButton, CopyNotice, useFormCopy } from "@/components/admin/form-copy";
import { FormWithPreview } from "@/components/admin/form-preview";
import { MatchCard } from "@/components/match-card";
import { usePublishPlannedEntry } from "@/components/admin/planned-booking";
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
import { Busy } from "@/components/admin/spinner";
import { copiedGameValues, savedGameKey } from "@/lib/admin-copy";
import { buildGamePreview, type PreviewSide } from "@/lib/admin-preview";
import { NEW_RECORD_EFFECTS, siteEffectLines } from "@/lib/admin-site-effects";
import { foldForSearch } from "@/lib/admin-suggestions";
import { type SwapFacts, swapSidesText } from "@/lib/admin-swap-sides";
import { DEFAULT_BORDER_COLOR, solidStripe } from "@/lib/logo-color-core";
import { pickVenue } from "@/lib/admin-venue-choice";
import type { GameFormChampionship, loadGameFormChoices } from "@/lib/admin-games-data";
import { PLAYERS_PER_SIDE } from "@/lib/club-labels";
import { gameEnd } from "@/lib/rules/time";

import { createGame, createGameEntry, createGameOpponent, type GameFormState, loadPreviewStripes, swapGameSides, updateGame } from "../actions";

// The game's header: the form of a new game and the top of a game's card. The championship comes first, because it
// decides which entries and opponents can play; each side is one of our entries or an opponent. In a friendly
// championship an entry can be made right here. The calculated end is shown grey, the known one is typed beside it.
// The venue's load is shown while typing; a clash is refused on saving, and the window then offers "Saglabāt tik un tā".
// Beside the form stands the card the site will show. "Kopēt" turns the saved game's form into a new game's, and an
// opponent that does not exist yet is made right under its side.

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

const COPY_LEFT_OUT = "Protokols, sastāvi un avoti netiek kopēti.";
/** What a copy starts without, among the fields the form does not hold in state. */
const NOT_COPIED_FIELDS = ["attendance"] as const;

export function GameForm({ choices, game: saved, copyOf, swap }: {
  choices: Choices;
  /** The saved game; none for a new one. `version` is sent back with a save (game-writes.ts gameVersion). */
  game?: { id: number; version: string; values: GameFormValues };
  /** The starting values of a new game copied from another (already without what is not copied). */
  copyOf?: GameFormValues;
  /** For a saved game: what «Samainīt saimniekus un viesus» would turn round. */
  swap?: SwapOffer;
}) {
  const copy = useFormCopy();
  // A saved game's form can turn into a copy (a create) without losing what is typed.
  const game = copy.isCopy ? undefined : saved;
  const isCopy = copy.isCopy || copyOf !== undefined;
  const initial = saved?.values ?? copyOf ?? EMPTY_VALUES;
  const { formRef, onSubmit, saveButton, state, dialog } = useConfirmedForm<GameFormState>(game ? updateGame.bind(null, game.id) : createGame, {
    mode: game ? "edit" : "create",
    title: game ? "Saglabāt spēli?" : "Izveidot spēli?",
    effects: game ? (changes) => siteEffectLines("game", changes) : NEW_RECORD_EFFECTS.game,
    // A clash of the venue may be saved anyway; the window holds the form still, so the slot is the refused one.
    retry: (result) => (result?.isClash ? { confirmLabel: "Saglabāt tik un tā", field: ["saveAnyway", "on"] } : null),
    isFinal: (result) => Boolean(result?.isOutdated),
    // Only the window offers saving anyway.
    alwaysAsk: true,
  });

  const [showAllChampionships, setShowAllChampionships] = useState(false);
  const [championshipId, setChampionshipId] = useState(initial.championshipId);
  const [home, setHome] = useState(initial.home);
  const [away, setAway] = useState(initial.away);
  const [createdEntries, setCreatedEntries] = useState<{ id: number; name: string; championshipId: number }[]>([]);
  const [createdOpponents, setCreatedOpponents] = useState<{ id: number; name: string; sportId: number }[]>([]);
  const [status, setStatus] = useState(initial.status);
  const [homeScore, setHomeScore] = useState(text(initial.homeScore));
  const [awayScore, setAwayScore] = useState(text(initial.awayScore));
  const [homePenalties, setHomePenalties] = useState(text(initial.homePenalties));
  const [awayPenalties, setAwayPenalties] = useState(text(initial.awayPenalties));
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
  const allOpponents = [
    ...choices.opponents,
    ...createdOpponents.filter((created) => !choices.opponents.some((opponent) => opponent.id === created.id))
      .map((created) => ({ ...created, logoUrl: null, aliases: [] as string[] })),
  ];
  const opponentOptions = allOpponents.filter((opponent) => championship !== null && opponent.sportId === championship.sportId);
  const venue = pickVenue(choices.venues, venueName);

  const regulation = {
    periods: periods ? Number(periods) : null,
    periodMinutes: periodMinutes ? Number(periodMinutes) : null,
  };
  const slot = { date, startTime, periods: regulation.periods, periodMinutes: regulation.periodMinutes };
  const calculatedEnd = date && startTime ? gameEnd({ ...slot, endTime: null }, championship) : null;
  const plannedEnd = date && startTime ? gameEnd({ ...slot, endTime: endTime || null }, championship) : null;
  const regulationHint = championship?.periods && championship.periodMinutes ? `${championship.periods} × ${championship.periodMinutes} min` : "nav norādīts";

  const preview = buildGamePreview(
    { championshipId, home, away, date, startTime, venue: venue?.name ?? venueName, status, homeScore, awayScore, homePenalties, awayPenalties },
    { ...choices, entries: entryOptions, opponents: opponentOptions },
  );
  const stripes = usePreviewStripes(home, away);
  // What the week calendar under the form draws as planned. The saved game's own card is hidden meanwhile; a copy
  // keeps the original on the calendar.
  usePublishPlannedEntry({
    eventType: "game",
    title: `${preview.home.name} – ${preview.away.name}`,
    location: venue?.name ?? venueName,
    venueId: venue?.id ?? null,
    championshipId: championship?.id ?? null,
    date,
    startTime,
    endTime: plannedEnd?.time ?? "",
    endDate: plannedEnd && plannedEnd.date !== date ? plannedEnd.date : undefined,
    // A cancelled or postponed game takes no time at the venue, so nothing is drawn for it.
    ...(status === "cancelled" || status === "postponed" ? { startTime: "" } : {}),
    editedUid: savedGameKey(game),
  });

  function startCopy() {
    copy.startCopy(() => {
      const values = copiedGameValues(initial);
      setStatus(values.status);
      setHomeScore("");
      setAwayScore("");
      setHomePenalties("");
      setAwayPenalties("");
      setEndTime("");
      const fields = formRef.current?.elements;
      for (const name of NOT_COPIED_FIELDS) {
        const field = fields?.namedItem(name);
        if (field instanceof HTMLInputElement) field.value = "";
      }
      const extraTime = fields?.namedItem("extraTime");
      if (extraTime instanceof HTMLInputElement) extraTime.checked = false;
    });
  }

  function newOpponentFor(side: PreviewSide, setSide: (value: PreviewSide) => void) {
    if (side.kind !== "opponent" || !championship) return null;
    return (
      <NewOpponent
        sportId={championship.sportId}
        sportName={championship.sportName}
        opponents={opponentOptions}
        onPick={(id) => setSide({ kind: "opponent", id })}
        onCreated={(created) => {
          setCreatedOpponents((current) => [...current, { ...created, sportId: championship.sportId }]);
          setSide({ kind: "opponent", id: created.id });
        }}
      />
    );
  }

  function changeChampionship(id: number) {
    setChampionshipId(id);
    // Entries and opponents of another championship (or sport) cannot stay.
    setHome((side) => ({ kind: side.kind, id: 0 }));
    setAway((side) => ({ kind: side.kind, id: 0 }));
  }

  const form = (
    <form ref={formRef} onSubmit={onSubmit} onChange={copy.markDirty} className="min-w-0 max-w-2xl">
      {game && <input type="hidden" name="version" value={game.version} />}
      {!game && <h1 className="mb-6 text-2xl font-extrabold text-club-navy">{isCopy ? "Jauna spēle (kopija)" : "Jauna spēle"}</h1>}
      {isCopy && (
        <>
          <CopyNotice />
          <p className="-mt-3 mb-5 text-sm text-slate-500">{COPY_LEFT_OUT}</p>
        </>
      )}

      <label className="block text-sm font-semibold text-club-navy">
        <span className="whitespace-nowrap">Čempionāts <HelpTip topic="game.championship" label="Čempionāts" /></span>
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
        <SideField label="Saimnieki" help={<HelpTip topic="game.sides" label="Saimnieki" />} side="home" value={home} onChange={setHome} entries={entryOptions} opponents={opponentOptions}>
          {newOpponentFor(home, setHome)}
        </SideField>
        <SideField label="Viesi" help={<HelpTip topic="game.sides" label="Viesi" />} side="away" value={away} onChange={setAway} entries={entryOptions} opponents={opponentOptions}>
          {newOpponentFor(away, setAway)}
        </SideField>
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
          kind: "game", location: venue?.name ?? venueName, venueId: venue?.id ?? null, championshipId: championship?.id ?? null, date, startTime,
          endTime: plannedEnd?.time ?? "", endDate: plannedEnd && plannedEnd.date !== date ? plannedEnd.date : undefined,
        }}
        excludeKey={savedGameKey(game)}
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
        <span className="whitespace-nowrap">Stāvoklis <HelpTip topic="game.status" label="Stāvoklis" /></span>
        <select name="status" value={status} onChange={(event) => setStatus(event.target.value)} className={FIELD_CLASS}>
          {STATUS_OPTIONS.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}
        </select>
      </label>

      <fieldset className="mt-4">
        <legend className="text-sm font-semibold text-club-navy"><span className="whitespace-nowrap">Rezultāts <HelpTip topic="game.result" label="Rezultāts" /></span></legend>
        <div className="mt-1.5 flex flex-wrap items-center gap-2">
          <input type="number" name="homeScore" min={0} step={1} value={homeScore} onChange={(event) => setHomeScore(event.target.value)} aria-label="Saimnieku vārti" className={SCORE_FIELD_CLASS} />
          <span aria-hidden="true">:</span>
          <input type="number" name="awayScore" min={0} step={1} value={awayScore} onChange={(event) => setAwayScore(event.target.value)} aria-label="Viesu vārti" className={SCORE_FIELD_CLASS} />
        </div>
        <p className="mt-1 text-xs text-slate-400">Rezultāts ietver papildlaiku; tukšs — spēle bez rezultāta (piemēram, bērnu spēle).</p>
        <div className="mt-3 flex flex-wrap items-center gap-2 text-sm text-club-navy">
          Pēcspēles sitieni:
          <input type="number" name="homePenalties" min={0} step={1} value={homePenalties} onChange={(event) => setHomePenalties(event.target.value)} aria-label="Saimnieku pēcspēles sitieni" className={SCORE_FIELD_CLASS} />
          <span aria-hidden="true">:</span>
          <input type="number" name="awayPenalties" min={0} step={1} value={awayPenalties} onChange={(event) => setAwayPenalties(event.target.value)} aria-label="Viesu pēcspēles sitieni" className={SCORE_FIELD_CLASS} />
        </div>
      </fieldset>

      <fieldset className="mt-4">
        <legend className="text-sm font-semibold text-club-navy">Formāts un reglaments (tukšs — kā čempionātam: <span className="whitespace-nowrap">{regulationHint}) <HelpTip topic="game.format" label="Formāts un reglaments" /></span></legend>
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
            <span className="whitespace-nowrap">Kārta <HelpTip topic="game.round" label="Kārta" /></span>
            <input type="text" name="round" defaultValue={initial.round} placeholder="5. kārta" className={FIELD_CLASS} />
          </label>
          <label className="block text-sm font-semibold text-club-navy">
            <span className="whitespace-nowrap">Skatītāji <HelpTip topic="game.attendance" label="Skatītāji" /></span>
            <input type="number" name="attendance" min={0} step={1} defaultValue={text(initial.attendance)} className={FIELD_CLASS} />
          </label>
        </div>
        <label className="mt-3 flex items-center gap-2 text-sm text-club-navy">
          <input type="checkbox" name="extraTime" defaultChecked={initial.extraTime} />
          Bija papildlaiks
        </label>
        <label className="mt-3 block text-sm font-semibold text-club-navy">
          Piezīme (nav <span className="whitespace-nowrap">obligāts) <HelpTip topic="game.notes" label="Piezīme" /></span>
          <textarea name="notes" rows={2} defaultValue={initial.notes} className={FIELD_CLASS} />
        </label>
      </fieldset>

      {state?.error && <p role="alert" className="mt-3 text-sm font-semibold text-club-red">{state.error}</p>}

      <SaveButton label={game ? "Saglabāt" : "Izveidot spēli"} {...saveButton} className="mt-6" />
      {game && (
        <>
          <CopyFormButton onClick={startCopy} />
          <span className="ml-1"><HelpTip topic="game.copy" label="Kopēt" /></span>
        </>
      )}
      {dialog}
      {copy.dialog}
    </form>
  );

  return (
    <FormWithPreview
      formWidth="wide"
      form={game && swap ? (
        <div className="min-w-0 max-w-2xl">
          {form}
          <SwapSides gameId={game.id} offer={swap} hasUnsaved={saveButton.disabledReason === null} />
        </div>
      ) : form}
      preview={
        <>
          <MatchCard game={preview} homeBorderStripe={stripes[0]} awayBorderStripe={stripes[1]} compact />
          {status === "cancelled" && <p className="mt-2 text-xs font-semibold text-amber-700">Atceltu spēli mājaslapa nerāda.</p>}
          <p className="mt-2 flex items-center gap-1 text-xs text-slate-400">Par priekšskatījumu <HelpTip topic="game.preview" label="Priekšskatījums" /></p>
        </>
      }
    />
  );
}

const PLAIN_STRIPE = solidStripe(DEFAULT_BORDER_COLOR);

/** The card's edge stripes for the chosen sides; the plain stripe until the server has answered (or if it does not). */
function usePreviewStripes(home: PreviewSide, away: PreviewSide): [string, string] {
  const key = `${home.kind}:${home.id}|${away.kind}:${away.id}`;
  const [loaded, setLoaded] = useState<{ key: string; stripes: string[] } | null>(null);
  useEffect(() => {
    let isCurrent = true;
    const sides = key.split("|").map((part) => {
      const [kind, id] = part.split(":");
      return { kind: kind as PreviewSide["kind"], id: Number(id) };
    });
    if (sides.every((side) => !side.id)) return;
    loadPreviewStripes(sides).then((stripes) => { if (isCurrent) setLoaded({ key, stripes }); }, () => {});
    return () => { isCurrent = false; };
  }, [key]);
  const stripes = loaded?.key === key ? loaded.stripes : [];
  return [stripes[0] ?? PLAIN_STRIPE, stripes[1] ?? PLAIN_STRIPE];
}

/** One side: our entry of the championship or an opponent of its sport. */
function SideField({ label, help, side, value, onChange, entries, opponents, children }: {
  label: string;
  help?: ReactNode;
  side: "home" | "away";
  value: { kind: SideKind; id: number };
  onChange: (value: { kind: SideKind; id: number }) => void;
  entries: { id: number; name: string }[];
  opponents: { id: number; name: string }[];
  /** Under the field: making an opponent that is not in the list. */
  children?: ReactNode;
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
      {children}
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
          {pending ? <Busy>Veido...</Busy> : "Izveidot"}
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

/** "Jauns pretinieks": an opponent of the championship's sport made without leaving the form. A name one already
 *  goes by is not made twice: that opponent is offered instead. */
function NewOpponent({ sportId, sportName, opponents, onPick, onCreated }: {
  sportId: number;
  sportName: string;
  opponents: { id: number; name: string; aliases: string[] }[];
  onPick: (id: number) => void;
  onCreated: (opponent: { id: number; name: string }) => void;
}) {
  const [isOpen, setIsOpen] = useState(false);
  const [name, setName] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [pending, startCreating] = useTransition();
  const step = useConfirmStep<true>(pending, error);
  const folded = foldForSearch(name);
  const existing = folded ? opponents.find((opponent) => [opponent.name, ...opponent.aliases].some((value) => foldForSearch(value) === folded)) : undefined;
  const isBlocked = !folded || existing !== undefined;

  function close() {
    setName("");
    setError(null);
    setIsOpen(false);
  }

  function create() {
    const values = new FormData();
    values.set("name", name);
    setError(null);
    startCreating(async () => {
      const result = await createGameOpponent(sportId, values).catch(() => ({ error: NO_ANSWER_TEXT }));
      if ("error" in result) {
        setError(result.error);
        return;
      }
      announceSaved("Pretinieks izveidots.");
      close();
      onCreated(result.ok);
    });
  }

  const ask = () => { if (!isBlocked) { if (CONFIRM_ON_CREATE) step.ask(true); else create(); } };

  if (!isOpen) {
    return (
      <div className="mt-2 flex items-center gap-1">
        <button type="button" onClick={() => setIsOpen(true)} className={SECONDARY_BUTTON_CLASS}>Jauns pretinieks</button>
        <HelpTip topic="game.newOpponent" label="Jauns pretinieks" />
      </div>
    );
  }
  return (
    <div className="mt-2 rounded-lg border border-slate-200 p-3">
      <label className="block text-sm font-semibold text-club-navy">
        Jaunā pretinieka nosaukums ({sportName})
        <input
          type="text"
          value={name}
          onChange={(event) => setName(event.target.value)}
          // Enter in this field must not send the game's form.
          onKeyDown={(event) => { if (event.key === "Enter") { event.preventDefault(); ask(); } }}
          className={FIELD_CLASS}
        />
      </label>
      {existing && (
        <p className="mt-2 text-sm text-club-navy">
          Šāds pretinieks jau ir: „{existing.name}”.{" "}
          <button type="button" onClick={() => { onPick(existing.id); close(); }} className={SECONDARY_BUTTON_CLASS}>Izvēlēties „{existing.name}”</button>
        </p>
      )}
      {error && <p role="alert" className="mt-2 text-sm font-semibold text-club-red">{error}</p>}
      <div className="mt-3 flex flex-wrap items-center gap-2">
        <button type="button" onClick={ask} disabled={pending || isBlocked} className={SECONDARY_BUTTON_CLASS}>{pending ? <Busy>Veido...</Busy> : "Izveidot"}</button>
        <button type="button" onClick={close} className={SECONDARY_BUTTON_CLASS}>Aizvērt</button>
        <DisabledReason text={!folded && "Vispirms ierakstiet nosaukumu"} />
      </div>
      <ConfirmDialog {...step.dialogState} title={`Izveidot pretinieku „${name.trim()}” (${sportName})?`} confirmLabel="Izveidot" onConfirm={create}>
        <p>Tas tiek saglabāts uzreiz, arī ja spēli nesaglabāsiet.</p>
        <p>Logo vēl nebūs: to pievieno pretinieka kartītē.</p>
      </ConfirmDialog>
    </div>
  );
}

type SwapOffer = { version: string; title: string; facts: SwapFacts };

/** Turning the game round is its own write, apart from the form's: it also turns the protocol. */
function SwapSides({ gameId, offer, hasUnsaved }: { gameId: number; offer: SwapOffer; hasUnsaved: boolean }) {
  const [error, setError] = useState<string | null>(null);
  const [pending, startSwapping] = useTransition();
  const step = useConfirmStep<true>(pending, error);
  const { changes, load } = swapSidesText(offer.facts);

  function swap() {
    setError(null);
    startSwapping(async () => {
      const result = await swapGameSides(gameId, offer.version).catch(() => ({ error: NO_ANSWER_TEXT }));
      if (result.error) setError(result.error);
      else announceSaved("Puses samainītas.");
    });
  }

  return (
    <div className="mt-4 flex flex-wrap items-center gap-2">
      <button type="button" onClick={() => step.ask(true)} disabled={pending || hasUnsaved} className={SECONDARY_BUTTON_CLASS}>
        Samainīt saimniekus un viesus
      </button>
      <HelpTip topic="game.swapSides" label="Samainīt saimniekus un viesus" />
      <DisabledReason text={hasUnsaved && "Vispirms saglabājiet izmaiņas formā."} />
      <ConfirmDialog
        {...step.dialogState}
        title={offer.title}
        confirmLabel="Samainīt"
        changes={changes}
        siteEffects={["Spēles kartītē un protokolā puses apmainīsies."]}
        onConfirm={swap}
      >
        {load.map((line) => <p key={line}>{line}</p>)}
      </ConfirmDialog>
    </div>
  );
}
