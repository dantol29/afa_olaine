"use client";

import { useState, type ReactNode } from "react";

import { TEXT_LINK_CLASS } from "@/components/admin/text-link";
import { HelpTip } from "@/components/admin/help-tip";
import { PlayerSearchBox } from "@/components/admin/sync/player-search-box";
import { similarRecords } from "@/lib/admin-sync/similar";
import type { AnswerOptions } from "@/lib/admin-sync-data";
import type { Option, ProposalCard } from "@/lib/admin-sync/cards";
import type { AnswerDraft } from "@/lib/admin-sync/drafts";
import { newPersonDraft } from "@/lib/admin-sync/questions";
import { formatIsoBirthdate } from "@/lib/birthdate";
import { NEW_PLAYER_STATUSES } from "@/lib/preview/roster-plan";

// The inputs of one question or suggestion: which of them shows depends on the card's input type (admin-sync/cards.ts);
// people, opponents and venues have a one-line control for the question's row. Each one reports the admin's answer as a draft (null: not answered); the server checks it before anything is written. A
// group's legend is for screen readers only where it would repeat the card's title.

const FIELD_CLASS = "w-full rounded-lg border border-line-strong px-3 py-2 text-sm text-fg outline-none focus:border-brand";
const LABEL_CLASS = "block text-xs font-semibold text-fg";
const ROW_FIELD_CLASS = "w-full min-w-0 rounded-lg border border-line-strong px-2 py-1.5 text-sm text-fg outline-none focus:border-brand";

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
    <label className="flex items-start gap-2 text-sm text-fg">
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

/** The fields of a «new person» answer: the name and status, for a player also the birth date. */
export function NewPersonFields({ draft, onChange }: { draft: Extract<AnswerDraft, { kind: "newPlayer" | "newStaff" }>; onChange: (draft: AnswerDraft) => void }) {
  const change = (changes: Record<string, unknown>) => onChange({ ...draft, ...changes } as AnswerDraft);
  return (
    <div className="flex flex-wrap items-end gap-3">
      <label className={`${LABEL_CLASS} min-w-48 flex-1`}>
        Vārds, uzvārds
        <input type="text" value={draft.name} onChange={(event) => change({ name: event.target.value })} className={`mt-1 ${FIELD_CLASS}`} />
      </label>
      {draft.kind === "newPlayer" && (
        <label className={`${LABEL_CLASS} w-36`}>
          Dzimšanas <span className="whitespace-nowrap">datums <HelpTip topic="question.newPersonDate" label="Dzimšanas datums" /></span>
          <input
            type="text" inputMode="numeric" placeholder="DD.MM.GGGG." value={draft.birthdate}
            onChange={(event) => change({ birthdate: event.target.value })} className={`mt-1 ${FIELD_CLASS}`}
          />
        </label>
      )}
      <label className={`${LABEL_CLASS} w-36`}>
        <span className="whitespace-nowrap">Statuss <HelpTip topic={draft.kind === "newPlayer" ? "player.status" : "staff.status"} label="Statuss" /></span>
        <select value={draft.status} onChange={(event) => change({ status: event.target.value })} className={`mt-1 ${FIELD_CLASS}`}>
          {NEW_PLAYER_STATUSES.map(({ status, label }) => <option key={status} value={status}>{label}</option>)}
        </select>
      </label>
      {draft.kind === "newPlayer" && (
        <label className="flex items-center gap-2 pb-2 text-sm text-fg">
          <input type="checkbox" checked={draft.approximateDate} onChange={(event) => change({ approximateDate: event.target.checked })} />
          Datums aptuvens
        </label>
      )}
      <span className="w-full text-xs text-fg-subtle">Jauns cilvēks mājaslapā netiek rādīts, kamēr to neieslēdz kartītē.</span>
    </div>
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
      {input.ownGoal && <p className="text-xs text-fg-subtle">Pašgols: izvēlieties komandu, kurai vārti ieskaitīti.</p>}
      {(["home", "away"] as const).map((chosen) => {
        const players = input[chosen];
        return (
          <div key={chosen}>
            <Radio name={group} checked={side?.side === chosen} onSelect={() => choose(chosen)}>
              {chosen === "home" ? "Mājinieki" : "Viesi"}
              {input.ownGoal
                ? players === null ? " (pašgolu guva pretinieks: vārds paliek teksts)" : " (pašgolu guva mūsu spēlētājs)"
                : players === null ? " (pretinieks: vārds paliek teksts)" : " (mūsu komanda)"}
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

function entryName(options: AnswerOptions, entryId: number): string {
  for (const list of Object.values(options.entries)) {
    const found = list.find((entry) => entry.id === entryId);
    if (found) return found.name;
  }
  return `pieteikums ${entryId}`;
}

/** Card inputs answered by one control in the question's own row. */
export function isRowInput(type: ProposalCard["input"]["type"]): boolean {
  return type === "person" || type === "opponent" || type === "venue";
}

const NEW_VALUE = "new";
const OTHER_VALUE = "other";
const OTHER_TEXT = "cits spēlētājs…";

/** The id after the one-letter prefix of a select's value ("p12" → 12). */
const idOf = (value: string) => Number(value.slice(1));

function RowSelect({ label, hint, value, onSelect, children }: {
  label: string; hint?: string; value: string; onSelect: (value: string) => void; children: ReactNode;
}) {
  return (
    <select aria-label={label} value={value} onChange={(event) => onSelect(event.target.value)} className={ROW_FIELD_CLASS}>
      <option value="">{hint ? `${label} · ${hint}` : label}</option>
      {children}
    </select>
  );
}

/** Someone with similar records is chosen from a list; someone without any has «new» to tick. A player may also be
 *  looked up among all of them: the source may spell the name unlike our card. */
function PersonControl({ card, draft, onChange, label, options }: RowInputProps & { card: ProposalCard & { input: { type: "person" } } }) {
  const { input } = card;
  const [searching, setSearching] = useState(false);
  const newText = input.staff ? "jauns cilvēks" : "jauns spēlētājs";
  const isNew = draft?.kind === "newPlayer" || draft?.kind === "newStaff";
  const foundByHand = draft?.kind === "player" && !input.candidates.some((candidate) => candidate.id === draft.playerId)
    ? options.players.find((player) => player.id === draft.playerId) : undefined;
  if (searching) {
    return (
      <PlayerSearchBox
        players={options.players} rowName={label} onCancel={() => setSearching(false)}
        onPick={(playerId) => { setSearching(false); onChange({ kind: "player", playerId }); }}
      />
    );
  }
  if (input.candidates.length === 0 && !foundByHand) {
    return (
      <div className="flex flex-wrap items-center gap-x-3">
        <label className="flex min-h-control-md items-center gap-2 text-sm font-semibold text-fg">
          <input type="checkbox" aria-label={`${newText}: ${label}`} checked={isNew} onChange={(event) => onChange(event.target.checked ? newPersonDraft(input) : null)} className="size-4" />
          {newText}
        </label>
        {!input.staff && !isNew && (
          <button type="button" aria-label={`${OTHER_TEXT} ${label}`} onClick={() => setSearching(true)} className="text-xs font-semibold text-brand underline">{OTHER_TEXT}</button>
        )}
      </div>
    );
  }
  const chosen = draft?.kind === "player" ? `p${draft.playerId}` : draft?.kind === "staff" ? `p${draft.staffId}` : isNew ? NEW_VALUE : "";
  return (
    <RowSelect
      label="kas tas ir?" value={chosen}
      onSelect={(value) => {
        if (value === OTHER_VALUE) setSearching(true);
        else onChange(value === "" ? null : value === NEW_VALUE ? newPersonDraft(input)
          : input.staff ? { kind: "staff", staffId: idOf(value) } : { kind: "player", playerId: idOf(value) });
      }}
    >
      {input.candidates.map((candidate) => (
        <option key={candidate.id} value={`p${candidate.id}`}>
          {[candidate.name, candidate.birthdate && formatIsoBirthdate(candidate.birthdate), ...candidate.marks].filter(Boolean).join(" · ")}
        </option>
      ))}
      {foundByHand && (
        <option value={`p${foundByHand.id}`}>
          {[foundByHand.name, foundByHand.birthdate && formatIsoBirthdate(foundByHand.birthdate)].filter(Boolean).join(" · ")}
        </option>
      )}
      <option value={NEW_VALUE}>+ {newText}</option>
      {!input.staff && <option value={OTHER_VALUE}>{OTHER_TEXT}</option>}
    </RowSelect>
  );
}

/** «līdzīgi: 2» in the empty field, so that a record of nearly the same name is seen before «new» is chosen. */
const similarHint = (similar: readonly Option[]) => (similar.length > 0 ? `līdzīgi: ${similar.length}` : undefined);

/** The records of a list, the similar ones first in a group of their own. */
function RecordOptions({ records, similar, prefix, label }: { records: readonly Option[]; similar: readonly Option[]; prefix: string; label: string }) {
  const first = new Set(similar.map((record) => record.id));
  const option = (record: Option) => <option key={record.id} value={`${prefix}${record.id}`}>{record.name}</option>;
  return (
    <>
      {similar.length > 0 && <optgroup label="līdzīgi">{similar.map(option)}</optgroup>}
      <optgroup label={label}>{records.filter((record) => !first.has(record.id)).map(option)}</optgroup>
    </>
  );
}

function OpponentControl({ card, draft, onChange, options }: RowInputProps & { card: ProposalCard & { input: { type: "opponent" } } }) {
  const { input } = card;
  const value = draft?.kind === "opponent" ? `o${draft.opponentId}` : draft?.kind === "entry" ? `e${draft.entryId}` : draft?.kind === "newOpponent" ? NEW_VALUE : "";
  const similar = similarRecords(card, options);
  return (
    <RowSelect
      label="kas tā ir?" hint={similarHint(similar)} value={value}
      onSelect={(next) => onChange(next === "" ? null : next === NEW_VALUE ? { kind: "newOpponent" }
        : next.startsWith("o") ? { kind: "opponent", opponentId: idOf(next) } : { kind: "entry", entryId: idOf(next) })}
    >
      <option value={NEW_VALUE}>+ jauns pretinieks</option>
      <optgroup label="mūsu pieteikums">
        {(options.entries[input.championshipId] ?? []).map((entry) => <option key={entry.id} value={`e${entry.id}`}>{entry.name}</option>)}
      </optgroup>
      <RecordOptions records={options.opponents[input.sportId] ?? []} similar={similar} prefix="o" label="esošs pretinieks" />
    </RowSelect>
  );
}

function VenueControl({ card, draft, onChange, options }: RowInputProps) {
  const value = draft?.kind === "venue" ? `v${draft.venueId}` : draft?.kind === "newVenue" ? NEW_VALUE : "";
  const similar = similarRecords(card, options);
  return (
    <RowSelect label="kur tas ir?" hint={similarHint(similar)} value={value} onSelect={(next) => onChange(next === "" ? null : next === NEW_VALUE ? { kind: "newVenue" } : { kind: "venue", venueId: idOf(next) })}>
      <option value={NEW_VALUE}>+ jauna vieta</option>
      <RecordOptions records={options.venues} similar={similar} prefix="v" label="esoša vieta" />
    </RowSelect>
  );
}

export type RowInputProps = Pick<InputProps, "card" | "options" | "draft" | "onChange"> & {
  /** Whom the row asks about, for the control's name. */
  label: string;
};

/** The control of a row input (see `isRowInput`). */
export function RowInput(props: RowInputProps) {
  const { card } = props;
  const { input } = card;
  switch (input.type) {
    case "person": return <PersonControl {...props} card={{ ...card, input }} />;
    case "opponent": return <OpponentControl {...props} card={{ ...card, input }} />;
    case "venue": return <VenueControl {...props} />;
    default: return null;
  }
}

/** The input of a card that needs room of its own. Cards that can only be rejected have none. */
export function ProposalInput(props: InputProps) {
  const { card, draft, onChange, options, pick, onPick } = props;
  const { input } = card;
  const group = `card-${card.proposalId}`;
  switch (input.type) {
    // Answered by `RowInput`.
    case "person": case "opponent": case "venue": case "plain": case "rejectOnly": case "oneGame": return null;
    case "side": return <SideInput {...props} card={{ ...card, input }} />;
    case "entryByNumber":
      return input.entryId === null ? <p className="text-xs text-fg-subtle">Numurs norāda uz mūsu pieteikumu, bet to neizdevās atrast: noraidiet jautājumu.</p> : (
        <div className="flex flex-col gap-1.5">
          <Radio name={group} checked={draft?.kind === "entry"} onSelect={() => onChange({ kind: "entry", entryId: input.entryId as number })}>
            tas ir mūsu pieteikums «{entryName(options, input.entryId)}»
          </Radio>
          {input.opponentId !== null && (
            <p className="text-xs text-fg-subtle">
              Ja pretiniekam ar šo nosaukumu jau ir spēles, tās pārceliet uz pieteikumu ar{" "}
              <a
                href={`/admin/pretinieki/${input.opponentId}?tab=musu&cempionats=${input.championshipId}&pieteikums=${input.entryId}`}
                className={`font-semibold text-brand ${TEXT_LINK_CLASS}`}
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
              {team.name} <span className="text-xs text-fg-subtle">({team.externalId})</span>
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
    case "time": {
      const typed = draft?.kind === "newGame" ? draft : null;
      // Both fields are one answer: changing one keeps the other.
      const answer = (time: string, venueId: number | undefined) => onChange(time === "" && venueId === undefined ? null
        : { kind: "newGame", ...(time === "" ? {} : { time }), ...(venueId === undefined ? {} : { venueId }) });
      return (
        <div className="flex flex-wrap items-end gap-3">
          <label className={`${LABEL_CLASS} w-40`}>
            Spēles laiks
            <input
              type="text" inputMode="numeric" placeholder="HH:MM" value={typed?.time ?? ""}
              onChange={(event) => answer(event.target.value, typed?.venueId)} className={`mt-1 ${FIELD_CLASS}`}
            />
          </label>
          {input.needsVenue && (
            <label className={`${LABEL_CLASS} min-w-48 max-w-sm flex-1`}>
              Spēles vieta
              <OptionSelect
                value={typed?.venueId ?? null} options={options.venues} placeholder="izvēlieties vietu"
                onSelect={(venueId) => answer(typed?.time ?? "", venueId ?? undefined)}
              />
            </label>
          )}
        </div>
      );
    }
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
          <Radio name={group} checked={draft?.kind === "unlinkGame"} onSelect={() => onChange({ kind: "unlinkGame" })}>atsaistīt avotu «{input.connection}» no spēles</Radio>
        </fieldset>
      );
    case "pick":
      return (
        <fieldset className="flex flex-col gap-1.5">
          <legend className="mb-1 text-xs font-bold text-fg">Kuru vērtību ņemt?</legend>
          {input.members.map((member) => (
            <Radio key={member.proposalId} name={group} checked={pick === member.proposalId} onSelect={() => onPick(member.proposalId)}>
              Ņemt {member.valueText} <span className="text-xs text-fg-subtle">({member.connection})</span>
            </Radio>
          ))}
        </fieldset>
      );
  }
}
