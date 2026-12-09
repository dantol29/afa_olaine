"use client";

import { UserRound } from "lucide-react";
import Image from "next/image";
import { useActionState, useState } from "react";

import { AdminLink } from "@/components/admin/admin-link";
import { RefusableDeleteButton } from "@/components/admin/refusable-delete-button";
import { foldForSearch } from "@/lib/admin-suggestions";
import { formatIsoBirthdate } from "@/lib/birthdate";
import { handleImageInputChange } from "@/lib/client-image-resize";
import { MIN_SHIRT_NUMBER, type PersonStatus, STATUS_LABELS } from "@/lib/club-labels";
import { positionOptions } from "@/lib/player-positions";

import {
  addNewRosterPlayer, addRosterPlayer, copyRoster, moveRosterRows, removeRosterRow, saveRosterRow, takeRosterRowFromProfile,
} from "../actions";

// Komandas → Sastāvs for one season: a row per player with this team's number, position and photo and "aizgājis";
// adding an existing or a new player; moving ticked players to another team of the season; copying another roster.
// Each row saves on its own. An empty number or position shows the profile's value faintly; "ņemt no profila" takes
// it explicitly (in futsal the admin usually leaves them empty).

type FormState = { error?: string; message?: string } | undefined;

export type RosterRowData = {
  id: number;
  number: number | null;
  position: string | null;
  hasLeft: boolean;
  photoUrl: string | null;
  player: { id: number; name: string; birthdate: string; number: number | null; position: string | null; status: PersonStatus; isVisible: boolean };
};
export type PlayerOption = { id: number; name: string; birthdate: string; status: PersonStatus };
export type TeamChoice = { id: number; label: string; sportId: number; isActive: boolean };
export type SeasonChoice = { id: number; name: string; sportId: number; isCurrent: boolean };

const FIELD_CLASS = "w-full rounded-lg border border-slate-200 px-3 py-2 text-sm text-club-navy outline-none focus:border-club-red";
const LABEL_CLASS = "block text-xs font-semibold text-club-navy";
const BUTTON_CLASS = "rounded-lg bg-club-red px-4 py-2 text-sm font-semibold text-white transition hover:bg-club-red-dark disabled:opacity-50";
const SECONDARY_BUTTON_CLASS = "rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm font-semibold text-club-navy hover:bg-slate-50 disabled:opacity-50";
const MOVE_FORM_ID = "roster-move";
/** Enough to find a player by a few letters; the rest is narrowed by typing. */
const MAX_SHOWN = 12;

function Result({ state }: { state: FormState }) {
  if (state?.error) return <p role="alert" className="mt-2 text-sm font-semibold text-club-red">{state.error}</p>;
  if (state?.message) return <p role="status" className="mt-2 text-sm font-semibold text-club-navy">{state.message}</p>;
  return null;
}

export function RosterEditor({
  teamId,
  seasonId,
  sportId,
  rows,
  players,
  teams,
  seasons,
}: {
  teamId: number;
  seasonId: number;
  sportId: number;
  rows: RosterRowData[];
  players: PlayerOption[];
  teams: TeamChoice[];
  seasons: SeasonChoice[];
}) {
  const inRoster = new Set(rows.filter((row) => !row.hasLeft).map((row) => row.player.id));

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-col gap-3">
        {rows.map((row) => <RosterRow key={row.id} row={row} />)}
        {rows.length === 0 && (
          <p className="rounded-xl bg-white p-8 text-center text-sm text-slate-400 shadow-sm">Šajā sezonā sastāvs vēl nav aizpildīts.</p>
        )}
      </div>

      {rows.length > 0 && (
        <MoveForm teamId={teamId} seasonId={seasonId} teams={teams.filter((team) => team.sportId === sportId && team.id !== teamId)} />
      )}
      <AddPlayer teamId={teamId} seasonId={seasonId} players={players} inRoster={inRoster} />
      <CopyForm teamId={teamId} seasonId={seasonId} teams={teams} seasons={seasons} />

      <div>
        <button type="button" disabled className={SECONDARY_BUTTON_CLASS} title="Būs pieejams nākamajā versijā">
          Importēt sarakstu
        </button>
        <span className="ml-3 text-xs text-slate-400">Saraksta ielīmēšana caur pārbaudi — drīzumā.</span>
      </div>
    </div>
  );
}

function RosterRow({ row }: { row: RosterRowData }) {
  const [state, formAction, pending] = useActionState(saveRosterRow.bind(null, row.id), undefined);
  const { player } = row;
  const numberHint = row.number === null && player.number !== null ? player.number : null;
  const positionHint = row.position === null && player.position !== null ? player.position : null;

  return (
    <div className={row.hasLeft ? "rounded-xl bg-white p-4 opacity-60 shadow-sm" : "rounded-xl bg-white p-4 shadow-sm"}>
      <div className="flex flex-wrap items-start gap-4">
        <label className="mt-2 flex items-center" title="Atzīmēt pārcelšanai">
          <input type="checkbox" name="rowIds" value={row.id} form={MOVE_FORM_ID} aria-label={`Atzīmēt ${player.name}`} />
        </label>
        {row.photoUrl ? (
          <Image src={row.photoUrl} alt={player.name} width={48} height={64} className="h-16 w-12 rounded-lg bg-club-gray-light object-contain object-bottom" />
        ) : (
          <div className="flex h-16 w-12 items-center justify-center rounded-lg bg-club-gray-light">
            <UserRound className="h-5 w-5 text-club-muted" strokeWidth={1.5} />
          </div>
        )}
        <div className="min-w-48 flex-1">
          <AdminLink href={`/admin/speletaji/${player.id}`} className="font-semibold text-club-navy hover:underline">{player.name}</AdminLink>
          <span className="block text-xs text-slate-400">
            {formatIsoBirthdate(player.birthdate)}
            {player.status !== "active" && ` · ${STATUS_LABELS[player.status]}`}
            {!player.isVisible && " · slēpts mājaslapā"}
            {row.hasLeft && <span className="font-semibold text-club-red"> · aizgājis</span>}
          </span>
        </div>
        <RefusableDeleteButton action={removeRosterRow.bind(null, row.id)} confirmMessage={`Noņemt ${player.name} no šīs sezonas sastāva?`} />
      </div>

      <form action={formAction} className="mt-3 flex flex-wrap items-end gap-3 pl-8">
        <label className={`${LABEL_CLASS} w-24`}>
          Numurs
          <input type="number" name="number" min={MIN_SHIRT_NUMBER} step={1} defaultValue={row.number ?? ""} placeholder={numberHint === null ? "" : String(numberHint)} className={`mt-1 ${FIELD_CLASS}`} />
          {numberHint !== null && <span className="mt-1 block font-normal text-slate-400">profilā: {numberHint}</span>}
        </label>
        <label className={`${LABEL_CLASS} w-40`}>
          Pozīcija
          <select name="position" defaultValue={row.position ?? ""} className={`mt-1 ${FIELD_CLASS}`}>
            <option value="">—</option>
            {positionOptions(row.position).map((position) => <option key={position} value={position}>{position}</option>)}
          </select>
          {positionHint !== null && <span className="mt-1 block font-normal text-slate-400">profilā: {positionHint}</span>}
        </label>
        <div className="w-56">
          <label className={LABEL_CLASS}>
            Foto šajā komandā
            <input
              type="file"
              name="photo"
              accept="image/*"
              onChange={handleImageInputChange}
              className="mt-1 block w-full text-xs text-club-navy file:mr-2 file:rounded-lg file:border-0 file:bg-club-gray-light file:px-2 file:py-1.5 file:text-xs file:font-semibold file:text-club-navy"
            />
          </label>
          {row.photoUrl && (
            <label className="mt-1 flex items-center gap-1.5 text-xs text-club-navy">
              <input type="checkbox" name="removePhoto" />
              Noņemt foto
            </label>
          )}
        </div>
        <label className="flex items-center gap-2 pb-2 text-sm font-semibold text-club-navy">
          <input type="checkbox" name="hasLeft" defaultChecked={row.hasLeft} />
          Aizgājis
        </label>
        <button type="submit" disabled={pending} className={BUTTON_CLASS}>{pending ? "Saglabā..." : "Saglabāt"}</button>
        {(numberHint !== null || positionHint !== null) && (
          <button
            type="submit"
            formAction={async () => { await takeRosterRowFromProfile(row.id); }}
            className={SECONDARY_BUTTON_CLASS}
          >
            Ņemt no profila
          </button>
        )}
      </form>
      <div className="pl-8"><Result state={state} /></div>
    </div>
  );
}

/** Teams to offer: active ones, and inactive ones too when "rādīt visus" is ticked. */
function useTeamChoices(teams: TeamChoice[]) {
  const [showAll, setShowAll] = useState(false);
  const toggle = (
    <label className="flex items-center gap-2 pb-2 text-sm text-club-navy">
      <input type="checkbox" checked={showAll} onChange={(event) => setShowAll(event.target.checked)} />
      Rādīt visus (arī neaktīvās)
    </label>
  );
  return { shown: showAll ? teams : teams.filter((team) => team.isActive), toggle };
}

function MoveForm({ teamId, seasonId, teams }: { teamId: number; seasonId: number; teams: TeamChoice[] }) {
  const [state, formAction, pending] = useActionState(moveRosterRows.bind(null, teamId, seasonId), undefined);
  const { shown, toggle } = useTeamChoices(teams);
  return (
    <section aria-labelledby="roster-move-title" className="rounded-xl bg-white p-4 shadow-sm">
      <h2 id="roster-move-title" className="text-sm font-bold text-club-navy">Pārcelt atzīmētos uz…</h2>
      <p className="mt-1 text-xs text-slate-400">
        Šajā sezonā: atzīmētie šeit kļūst „aizgājis”, jaunajā komandā — jauna rinda bez numura, pozīcijas un foto.
      </p>
      <form id={MOVE_FORM_ID} action={formAction} className="mt-3 flex flex-wrap items-end gap-3">
        <label className={`${LABEL_CLASS} w-56`}>
          Komanda
          <select name="targetTeamId" required defaultValue="" className={`mt-1 ${FIELD_CLASS}`}>
            <option value="" disabled>Izvēlies...</option>
            {shown.map((team) => <option key={team.id} value={team.id}>{team.label}{team.isActive ? "" : " (neaktīva)"}</option>)}
          </select>
        </label>
        {toggle}
        <button type="submit" disabled={pending} className={BUTTON_CLASS}>Pārcelt</button>
      </form>
      <Result state={state} />
    </section>
  );
}

function CopyForm({ teamId, seasonId, teams, seasons }: { teamId: number; seasonId: number; teams: TeamChoice[]; seasons: SeasonChoice[] }) {
  const [state, formAction, pending] = useActionState(copyRoster.bind(null, teamId, seasonId), undefined);
  const { shown, toggle } = useTeamChoices(teams.filter((team) => team.id !== teamId));
  const [sourceTeamId, setSourceTeamId] = useState<number | null>(null);
  const sourceSport = teams.find((team) => team.id === sourceTeamId)?.sportId ?? null;
  const sourceSeasons = seasons.filter((season) => season.sportId === sourceSport);

  return (
    <section aria-labelledby="roster-copy-title" className="rounded-xl bg-white p-4 shadow-sm">
      <h2 id="roster-copy-title" className="text-sm font-bold text-club-navy">Kopēt sastāvu no…</h2>
      <p className="mt-1 text-xs text-slate-400">
        No citas komandas: spēlētāji (bez „aizgājis”) tiek pievienoti šim sastāvam bez numura, pozīcijas un foto; esošās
        rindas netiek mainītas.
      </p>
      <form
        action={formAction}
        onSubmit={(event) => {
          if (!window.confirm("Kopēt izvēlēto sastāvu uz šo sezonu?")) event.preventDefault();
        }}
        className="mt-3 flex flex-wrap items-end gap-3"
      >
        <label className={`${LABEL_CLASS} w-56`}>
          Komanda
          <select
            name="sourceTeamId"
            required
            value={sourceTeamId ?? ""}
            onChange={(event) => setSourceTeamId(event.target.value ? Number(event.target.value) : null)}
            className={`mt-1 ${FIELD_CLASS}`}
          >
            <option value="" disabled>Izvēlies...</option>
            {shown.map((team) => <option key={team.id} value={team.id}>{team.label}{team.isActive ? "" : " (neaktīva)"}</option>)}
          </select>
        </label>
        <label className={`${LABEL_CLASS} w-44`}>
          Sezona
          <select
            key={sourceSport ?? "none"}
            name="sourceSeasonId"
            required
            defaultValue={sourceSeasons.find((season) => season.isCurrent)?.id ?? sourceSeasons[0]?.id ?? ""}
            className={`mt-1 ${FIELD_CLASS}`}
          >
            {sourceSeasons.map((season) => (
              <option key={season.id} value={season.id}>{season.name}{season.isCurrent ? " (pašreizējā)" : ""}</option>
            ))}
          </select>
        </label>
        {toggle}
        <button type="submit" disabled={pending || sourceTeamId === null} className={BUTTON_CLASS}>Kopēt</button>
      </form>
      <Result state={state} />
    </section>
  );
}

function AddPlayer({ teamId, seasonId, players, inRoster }: { teamId: number; seasonId: number; players: PlayerOption[]; inRoster: Set<number> }) {
  const [mode, setMode] = useState<"existing" | "new">("existing");
  return (
    <section aria-labelledby="roster-add-title" className="rounded-xl bg-white p-4 shadow-sm">
      <div className="flex flex-wrap items-center gap-4">
        <h2 id="roster-add-title" className="text-sm font-bold text-club-navy">Pievienot spēlētāju</h2>
        <label className="flex items-center gap-1.5 text-sm text-club-navy">
          <input type="radio" name="addMode" checked={mode === "existing"} onChange={() => setMode("existing")} />
          esošs spēlētājs
        </label>
        <label className="flex items-center gap-1.5 text-sm text-club-navy">
          <input type="radio" name="addMode" checked={mode === "new"} onChange={() => setMode("new")} />
          jauns spēlētājs
        </label>
      </div>
      {mode === "existing"
        ? <AddExistingPlayer teamId={teamId} seasonId={seasonId} players={players} inRoster={inRoster} />
        : <AddNewPlayer teamId={teamId} seasonId={seasonId} />}
    </section>
  );
}

function AddExistingPlayer({ teamId, seasonId, players, inRoster }: { teamId: number; seasonId: number; players: PlayerOption[]; inRoster: Set<number> }) {
  const [state, formAction, pending] = useActionState(addRosterPlayer.bind(null, teamId, seasonId), undefined);
  const [query, setQuery] = useState("");
  const [selectedId, setSelectedId] = useState<number | null>(null);
  const selected = players.find((player) => player.id === selectedId) ?? null;
  const folded = foldForSearch(query.trim());
  const matches = folded ? players.filter((player) => foldForSearch(player.name).includes(folded)).slice(0, MAX_SHOWN) : [];

  return (
    <form action={formAction} className="mt-3">
      <input type="hidden" name="playerId" value={selectedId ?? ""} />
      {selected ? (
        <div className="flex flex-wrap items-center gap-3">
          <span className="rounded-lg border border-slate-200 px-3 py-2 text-sm text-club-navy">
            {selected.name} <span className="text-slate-400">({formatIsoBirthdate(selected.birthdate)})</span>
          </span>
          <button type="button" onClick={() => setSelectedId(null)} className="text-xs font-semibold text-club-red hover:underline">Mainīt</button>
          <button type="submit" disabled={pending} className={BUTTON_CLASS}>Pievienot</button>
        </div>
      ) : (
        <>
          <input
            type="search"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="Meklēt spēlētāju pēc vārda…"
            aria-label="Meklēt spēlētāju"
            className={FIELD_CLASS}
          />
          {matches.length > 0 && (
            <ul className="mt-1 overflow-hidden rounded-lg border border-slate-200 bg-white text-sm">
              {matches.map((player) => (
                <li key={player.id}>
                  <button
                    type="button"
                    disabled={inRoster.has(player.id)}
                    onClick={() => setSelectedId(player.id)}
                    className="flex w-full items-center justify-between gap-3 px-3 py-2 text-left text-club-navy hover:bg-club-gray-light disabled:cursor-not-allowed disabled:text-slate-400"
                  >
                    <span>
                      {player.name} <span className="text-slate-400">({formatIsoBirthdate(player.birthdate)}, {STATUS_LABELS[player.status]})</span>
                    </span>
                    {inRoster.has(player.id) && <span className="text-xs">jau sastāvā</span>}
                  </button>
                </li>
              ))}
            </ul>
          )}
          <p className="mt-1 text-xs text-slate-400">Vienādvārdiešus atšķir pēc dzimšanas datuma.</p>
        </>
      )}
      <Result state={state} />
    </form>
  );
}

function AddNewPlayer({ teamId, seasonId }: { teamId: number; seasonId: number }) {
  const [state, formAction, pending] = useActionState(addNewRosterPlayer.bind(null, teamId, seasonId), undefined);
  return (
    <form action={formAction} className="mt-3 flex flex-wrap items-end gap-3">
      <label className={`${LABEL_CLASS} min-w-48 flex-1`}>
        Vārds, uzvārds
        <input type="text" name="name" required className={`mt-1 ${FIELD_CLASS}`} />
      </label>
      <label className={`${LABEL_CLASS} w-36`}>
        Dzimšanas datums
        <input type="text" name="birthdate" required inputMode="numeric" placeholder="DD.MM.GGGG." className={`mt-1 ${FIELD_CLASS}`} />
      </label>
      <label className={`${LABEL_CLASS} w-36`}>
        Statuss
        <select name="status" defaultValue="active" className={`mt-1 ${FIELD_CLASS}`}>
          {(["active", "former", "external"] as const).map((status) => <option key={status} value={status}>{STATUS_LABELS[status]}</option>)}
        </select>
      </label>
      <label className="flex items-center gap-2 pb-2 text-sm font-semibold text-club-navy">
        <input type="checkbox" name="isVisible" defaultChecked />
        Rādīt mājaslapā
      </label>
      <button type="submit" disabled={pending} className={BUTTON_CLASS}>Izveidot un pievienot</button>
      <div className="w-full"><Result state={state} /></div>
    </form>
  );
}
