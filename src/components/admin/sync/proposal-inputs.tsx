"use client";

import type { ReactNode } from "react";

import { TEXT_LINK_CLASS } from "@/components/admin/text-link";
import { HelpTip } from "@/components/admin/help-tip";
import type { AnswerOptions } from "@/lib/admin-sync-data";
import type { Option, ProposalCard } from "@/lib/admin-sync/cards";
import type { AnswerDraft } from "@/lib/admin-sync/drafts";
import { formatIsoBirthdate } from "@/lib/birthdate";
import { NEW_PLAYER_STATUSES } from "@/lib/preview/roster-plan";

// The inputs of one question card: which of them shows depends on the card's input type (admin-sync/cards.ts). Each
// one reports the admin's answer as a draft (null: not answered); the server checks it before anything is written. A
// group's legend is for screen readers only where it would repeat the card's title.

const FIELD_CLASS = "w-full rounded-lg border border-slate-200 px-3 py-2 text-sm text-club-navy outline-none focus:border-club-red";
const LABEL_CLASS = "block text-xs font-semibold text-club-navy";

export type InputProps = {
  card: ProposalCard;
  options: AnswerOptions;
  draft: AnswerDraft | null;
  onChange: (draft: AnswerDraft | null) => void;
  /** For a disagreement: the member picked (its proposal number); null — none. */
  pick: number | null;
  onPick: (proposalId: number | null) => void;
};

function Radio({ name, checked, onSelect, children }: { name: string; checked: boolean; onSelect: () => void; children: ReactNode }) {
  return (
    <label className="flex items-start gap-2 text-sm text-club-navy">
      <input type="radio" name={name} className="mt-1" checked={checked} onChange={onSelect} />
      <span className="flex-1">{children}</span>
    </label>
  );
}

function OptionSelect({ value, options, placeholder, onSelect }: { value: number | null; options: readonly Option[]; placeholder: string; onSelect: (id: number | null) => void }) {
  return (
    <select
      aria-label={placeholder}
      value={value ?? ""}
      onChange={(event) => onSelect(event.target.value === "" ? null : Number(event.target.value))}
      className={`mt-1 ${FIELD_CLASS}`}
    >
      <option value="">{placeholder}</option>
      {options.map((option) => <option key={option.id} value={option.id}>{option.name}</option>)}
    </select>
  );
}

function PersonInput({ card, draft, onChange }: InputProps & { card: ProposalCard & { input: { type: "person" } } }) {
  const { input } = card;
  const group = `who-${card.proposalId}`;
  const newPerson = draft?.kind === "newPlayer" || draft?.kind === "newStaff" ? draft : null;
  const startNew = (): AnswerDraft => (input.staff
    ? { kind: "newStaff", name: input.name, status: input.newStatus }
    : { kind: "newPlayer", name: input.name, birthdate: input.birthdate === null ? "" : formatIsoBirthdate(input.birthdate), status: input.newStatus, approximateDate: false });
  const change = (changes: Record<string, unknown>) => onChange({ ...(newPerson ?? startNew()), ...changes } as AnswerDraft);
  return (
    <fieldset className="flex flex-col gap-1.5">
      <legend className="sr-only">{input.staff ? "Kurš cilvēks tas ir?" : "Kas tas ir?"}</legend>
      {input.candidates.map((candidate) => (
        <Radio
          key={candidate.id}
          name={group}
          checked={draft?.kind === (input.staff ? "staff" : "player") && (draft.kind === "staff" ? draft.staffId : draft.kind === "player" ? draft.playerId : 0) === candidate.id}
          onSelect={() => onChange(input.staff ? { kind: "staff", staffId: candidate.id } : { kind: "player", playerId: candidate.id })}
        >
          <span className="font-semibold">{candidate.name}</span>{" "}
          {candidate.birthdate && <span className="text-slate-500">{formatIsoBirthdate(candidate.birthdate)}</span>}
          {candidate.marks.map((mark) => <span key={mark} className="ml-1.5 rounded bg-club-gray-light px-1.5 py-0.5 text-xs text-club-navy">{mark}</span>)}
        </Radio>
      ))}
      <Radio name={group} checked={newPerson !== null} onSelect={() => onChange(startNew())}>{input.staff ? "jauns cilvēks" : "jauns spēlētājs"}</Radio>
      {newPerson && (
        <div className="ml-6 flex flex-wrap items-end gap-3">
          <label className={`${LABEL_CLASS} min-w-48 flex-1`}>
            Vārds, uzvārds
            <input type="text" value={newPerson.name} onChange={(event) => change({ name: event.target.value })} className={`mt-1 ${FIELD_CLASS}`} />
          </label>
          {newPerson.kind === "newPlayer" && (
            <label className={`${LABEL_CLASS} w-36`}>
              Dzimšanas datums <HelpTip topic="question.newPersonDate" label="Dzimšanas datums" />
              <input
                type="text" inputMode="numeric" placeholder="DD.MM.GGGG." value={newPerson.birthdate}
                onChange={(event) => change({ birthdate: event.target.value })} className={`mt-1 ${FIELD_CLASS}`}
              />
            </label>
          )}
          <label className={`${LABEL_CLASS} w-36`}>
            Statuss <HelpTip topic={newPerson.kind === "newPlayer" ? "player.status" : "staff.status"} label="Statuss" />
            <select value={newPerson.status} onChange={(event) => change({ status: event.target.value })} className={`mt-1 ${FIELD_CLASS}`}>
              {NEW_PLAYER_STATUSES.map(({ status, label }) => <option key={status} value={status}>{label}</option>)}
            </select>
          </label>
          {newPerson.kind === "newPlayer" && (
            <label className="flex items-center gap-2 pb-2 text-sm text-club-navy">
              <input type="checkbox" checked={newPerson.approximateDate} onChange={(event) => change({ approximateDate: event.target.checked })} />
              Datums aptuvens
            </label>
          )}
          <span className="w-full text-xs text-slate-400">Jauns cilvēks mājaslapā netiek rādīts, kamēr to neieslēdz kartītē.</span>
        </div>
      )}
    </fieldset>
  );
}

function SideInput({ card, draft, onChange }: InputProps & { card: ProposalCard & { input: { type: "side" } } }) {
  const { input } = card;
  const group = `side-${card.proposalId}`;
  const side = draft?.kind === "side" ? draft : null;
  const choose = (chosen: "home" | "away") => onChange({ kind: "side", side: chosen, playerId: null });
  return (
    <fieldset className="flex flex-col gap-1.5">
      <legend className="sr-only">Par kuru pusi?</legend>
      {(["home", "away"] as const).map((chosen) => {
        const players = input[chosen];
        return (
          <div key={chosen}>
            <Radio name={group} checked={side?.side === chosen} onSelect={() => choose(chosen)}>
              {chosen === "home" ? "Mājinieki" : "Viesi"}{players === null ? " (pretinieks: vārds paliek teksts)" : " (mūsu komanda)"}
            </Radio>
            {side?.side === chosen && players !== null && (
              <div className="ml-6">
                <OptionSelect
                  value={side.playerId} options={players} placeholder="spēlētājs nav izvēlēts: vārds paliek teksts"
                  onSelect={(playerId) => onChange({ kind: "side", side: chosen, playerId })}
                />
              </div>
            )}
          </div>
        );
      })}
    </fieldset>
  );
}

function OpponentInput({ card, draft, onChange, options }: InputProps & { card: ProposalCard & { input: { type: "opponent" } } }) {
  const { input } = card;
  const group = `opponent-${card.proposalId}`;
  return (
    <fieldset className="flex flex-col gap-1.5">
      <legend className="sr-only">Kas tā ir?</legend>
      <div>
        <Radio name={group} checked={draft?.kind === "opponent"} onSelect={() => onChange({ kind: "opponent", opponentId: 0 })}>esošs pretinieks</Radio>
        {draft?.kind === "opponent" && (
          <div className="ml-6">
            <OptionSelect
              value={draft.opponentId || null} options={options.opponents[input.sportId] ?? []} placeholder="izvēlieties pretinieku"
              onSelect={(opponentId) => onChange({ kind: "opponent", opponentId: opponentId ?? 0 })}
            />
          </div>
        )}
      </div>
      <Radio name={group} checked={draft?.kind === "newOpponent"} onSelect={() => onChange({ kind: "newOpponent" })}>jauns pretinieks</Radio>
      <div>
        <Radio name={group} checked={draft?.kind === "entry"} onSelect={() => onChange({ kind: "entry", entryId: 0 })}>mūsu pieteikums</Radio>
        {draft?.kind === "entry" && (
          <div className="ml-6">
            <OptionSelect
              value={draft.entryId || null} options={options.entries[input.championshipId] ?? []} placeholder="izvēlieties pieteikumu"
              onSelect={(entryId) => onChange({ kind: "entry", entryId: entryId ?? 0 })}
            />
          </div>
        )}
      </div>
    </fieldset>
  );
}

function entryName(options: AnswerOptions, entryId: number): string {
  for (const list of Object.values(options.entries)) {
    const found = list.find((entry) => entry.id === entryId);
    if (found) return found.name;
  }
  return `pieteikums ${entryId}`;
}

function VenueInput({ card, draft, onChange, options }: InputProps) {
  const group = `venue-${card.proposalId}`;
  return (
    <fieldset className="flex flex-col gap-1.5">
      <legend className="sr-only">Kur tas ir?</legend>
      <div>
        <Radio name={group} checked={draft?.kind === "venue"} onSelect={() => onChange({ kind: "venue", venueId: 0 })}>esoša vieta</Radio>
        {draft?.kind === "venue" && (
          <div className="ml-6">
            <OptionSelect
              value={draft.venueId || null} options={options.venues} placeholder="izvēlieties vietu"
              onSelect={(venueId) => onChange({ kind: "venue", venueId: venueId ?? 0 })}
            />
          </div>
        )}
      </div>
      <Radio name={group} checked={draft?.kind === "newVenue"} onSelect={() => onChange({ kind: "newVenue" })}>jauna vieta</Radio>
    </fieldset>
  );
}

/** The input of a card. Cards that can only be rejected have none. */
export function ProposalInput(props: InputProps) {
  const { card, draft, onChange, options, pick, onPick } = props;
  const { input } = card;
  const group = `card-${card.proposalId}`;
  switch (input.type) {
    case "plain": case "rejectOnly": return null;
    case "person": return <PersonInput {...props} card={{ ...card, input }} />;
    case "side": return <SideInput {...props} card={{ ...card, input }} />;
    case "opponent": return <OpponentInput {...props} card={{ ...card, input }} />;
    case "venue": return <VenueInput {...props} />;
    case "entryByNumber":
      return input.entryId === null ? <p className="text-xs text-slate-500">Numurs norāda uz mūsu pieteikumu, bet to neizdevās atrast: noraidiet jautājumu.</p> : (
        <div className="flex flex-col gap-1.5">
          <Radio name={group} checked={draft?.kind === "entry"} onSelect={() => onChange({ kind: "entry", entryId: input.entryId as number })}>
            tas ir mūsu pieteikums «{entryName(options, input.entryId)}»
          </Radio>
          {input.opponentId !== null && (
            <p className="text-xs text-slate-500">
              Ja pretiniekam ar šo nosaukumu jau ir spēles, tās pārceliet uz pieteikumu ar{" "}
              <a
                href={`/admin/pretinieki/${input.opponentId}?tab=musu&cempionats=${input.championshipId}&pieteikums=${input.entryId}`}
                className={`font-semibold text-club-red ${TEXT_LINK_CLASS}`}
              >
                „Tā ir mūsu komanda”
              </a>.
            </p>
          )}
        </div>
      );
    case "team":
      return (
        <fieldset className="flex flex-col gap-1.5">
          <legend className="sr-only">Kura komanda ir mūsu?</legend>
          {input.teams.map((team) => (
            <Radio key={team.externalId} name={group} checked={draft?.kind === "team" && draft.externalId === team.externalId} onSelect={() => onChange({ kind: "team", externalId: team.externalId })}>
              {team.name} <span className="text-xs text-slate-400">({team.externalId})</span>
            </Radio>
          ))}
        </fieldset>
      );
    case "sameGame":
      return (
        <fieldset className="flex flex-col gap-1.5">
          <legend className="sr-only">Tā ir šī spēle?</legend>
          {input.candidates.map((candidate) => (
            <Radio key={candidate.gameId} name={group} checked={draft?.kind === "sameGame" && draft.gameId === candidate.gameId} onSelect={() => onChange({ kind: "sameGame", gameId: candidate.gameId })}>
              jā, tā ir šī spēle: {candidate.label}
            </Radio>
          ))}
          <Radio name={group} checked={draft?.kind === "newGame"} onSelect={() => onChange({ kind: "newGame" })}>nē, tā ir cita spēle</Radio>
        </fieldset>
      );
    case "time":
      return (
        <label className={`${LABEL_CLASS} w-40`}>
          Spēles laiks
          <input
            type="text" inputMode="numeric" placeholder="HH:MM" value={draft?.kind === "newGame" ? draft.time ?? "" : ""}
            onChange={(event) => onChange(event.target.value === "" ? null : { kind: "newGame", time: event.target.value })} className={`mt-1 ${FIELD_CLASS}`}
          />
        </label>
      );
    case "newGameVenue":
      return (
        <label className={`${LABEL_CLASS} max-w-sm`}>
          Spēles vieta
          <OptionSelect
            value={draft?.kind === "newGame" ? draft.venueId ?? null : null} options={options.venues} placeholder="izvēlieties vietu"
            onSelect={(venueId) => onChange(venueId === null ? null : { kind: "newGame", venueId })}
          />
        </label>
      );
    case "variant":
      return (
        <fieldset className="flex flex-col gap-1.5">
          <legend className="sr-only">Kurš variants?</legend>
          {input.variants.map((variant) => (
            <Radio key={variant.sourceId} name={group} checked={draft?.kind === "newGame" && draft.sourceId === variant.sourceId} onSelect={() => onChange({ kind: "newGame", sourceId: variant.sourceId })}>
              {variant.text}
            </Radio>
          ))}
        </fieldset>
      );
    case "missing":
      return (
        <fieldset className="flex flex-col gap-1.5">
          <Radio name={group} checked={draft?.kind === "cancelGame"} onSelect={() => onChange({ kind: "cancelGame" })}>atcelt spēli</Radio>
          <Radio name={group} checked={draft?.kind === "unlinkGame"} onSelect={() => onChange({ kind: "unlinkGame" })}>atsaistīt šo avotu no spēles</Radio>
        </fieldset>
      );
    case "pick":
      return (
        <fieldset className="flex flex-col gap-1.5">
          <legend className="mb-1 text-xs font-bold text-club-navy">Kuru vērtību ņemt?</legend>
          {input.members.map((member) => (
            <Radio key={member.proposalId} name={group} checked={pick === member.proposalId} onSelect={() => onPick(member.proposalId)}>
              Ņemt {member.valueText} <span className="text-xs text-slate-400">({member.connection})</span>
            </Radio>
          ))}
        </fieldset>
      );
  }
}
