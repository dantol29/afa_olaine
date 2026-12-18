"use client";

import { Fragment, type ReactNode, useState } from "react";

import { HelpTip } from "@/components/admin/help-tip";
import { PersonGames } from "@/components/admin/sync/person-games";
import { KIND_HELP } from "@/components/admin/sync/kind-help";
import { isRowInput, NewPersonFields, ProposalInput, RowInput } from "@/components/admin/sync/proposal-inputs";
import { TEXT_LINK_CLASS, TextLink } from "@/components/admin/text-link";
import type { AnswerOptions } from "@/lib/admin-sync-data";
import { applyLabel, canApply, cardReady, draftReady, type ProposalCard } from "@/lib/admin-sync/cards";
import type { AnswerDraft } from "@/lib/admin-sync/drafts";
import { alsoText, newPersonDraft, rowName } from "@/lib/admin-sync/questions";
import { STATUS_LABELS } from "@/lib/club-labels";
import { cn } from "@/lib/utils";
import type { ProposalKind } from "@/lib/sync/types";

// One question of «Pārbaude» as one row: whom or what it is about with the key facts, the answer and the buttons (two
// lines on a phone). Questions that need more room, and the fields of a new person, open under the row.

const APPLY_CLASS = "rounded-lg bg-brand text-on-brand px-3 py-1.5 text-sm font-semibold transition hover:bg-brand-strong disabled:opacity-50";
const REJECT_CLASS = "rounded-lg border border-line-strong bg-surface px-3 py-1.5 text-sm font-semibold text-fg disabled:opacity-50";

/** The usual kind of each tab: its rows do not repeat the title. */
const PLAIN_KINDS: ReadonlySet<ProposalKind> = new Set(["unknown_opponent", "unknown_venue", "unknown_person"]);

/** Facts of the source that only say something is missing: in a row they cost a line and do not help to answer. */
const EMPTY_FACTS: ReadonlySet<string> = new Set(["pozīcijas avotā nav", "dzimšanas datuma protokolā nav"]);

/** "date time" of a game's text "date time, home – away". */
const whenOf = (game: string) => game.split(",")[0];

/** A piece of the grey line that moves to the next line whole instead of breaking in the middle of a name. */
const KEEP_TOGETHER = "inline-block max-w-full align-top";

/** The «?» after a text, kept on one line with its last word so that it never wraps alone. */
function withHelp(text: string, help: ReactNode) {
  const cut = text.lastIndexOf(" ") + 1;
  return <>{text.slice(0, cut)}<span className="whitespace-nowrap">{text.slice(cut)} {help}</span></>;
}

/** What helps to answer: what the source says of a person, or the games that wait for a name. */
function factsOf(card: ProposalCard): string[] {
  const facts = [...(card.context ? [card.context] : []), ...(card.origin ? [card.origin] : []), ...(card.subject?.facts ?? []).filter((fact) => !EMPTY_FACTS.has(fact))];
  const games = isRowInput(card.input.type) ? card.notCreated?.games : undefined;
  // The day and time only: the row's name already says who waits.
  if (games?.length) facts.push(games.length === 1 ? `gaida spēle ${whenOf(games[0])}` : `gaida spēles (${games.length}), pirmā ${whenOf(games[0])}`);
  return facts;
}

export function QuestionRow({ card, showConnection, options, draft, note, stale, pending, message, onChange, onApply, onReject }: {
  card: ProposalCard;
  /** The questions come from more than one connection, so a row says which it is from. */
  showConnection: boolean;
  options: AnswerOptions;
  draft: AnswerDraft | null;
  /** Why the row was left out of a bulk tick, or what its tick would do twice. */
  note: string | undefined;
  stale: boolean;
  pending: boolean;
  /** The server's refusal of this question. */
  message: string | undefined;
  onChange: (draft: AnswerDraft | null) => void;
  onApply: () => void;
  onReject: () => void;
}) {
  const newPerson = draft?.kind === "newPlayer" || draft?.kind === "newStaff" ? draft : null;
  // Unfinished fields open by themselves and then stay as the admin left them, so typing does not close them.
  const [open, setOpen] = useState<boolean | null>(() => (newPerson && !draftReady(newPerson) ? true : null));
  if (newPerson && open === null && !draftReady(newPerson)) setOpen(true);
  if (!newPerson && open !== null) setOpen(null);
  const fieldsOpen = newPerson !== null && open === true;

  // What would be created is repeated under the row only when it is no longer what the source says.
  const edited = newPerson !== null && card.input.type === "person" && JSON.stringify(newPerson) !== JSON.stringify(newPersonDraft(card.input));
  const name = rowName(card);
  const titled = !PLAIN_KINDS.has(card.kind) && name !== card.title;
  const help = PLAIN_KINDS.has(card.kind) ? null : <HelpTip topic={KIND_HELP[card.kind]} label={card.title} />;
  const label = `${card.title} № ${card.proposalId}`;
  const ready = cardReady(card, draft, null);
  const ownRoom = !isRowInput(card.input.type) && card.input.type !== "rejectOnly";

  return (
    <li aria-label={label} className="px-3 py-2.5 sm:px-4">
      <div className="flex flex-col gap-2 md:grid md:grid-cols-[minmax(0,1fr)_16rem_auto] md:items-center md:gap-4">
        <div className="min-w-0">
          <div className="break-words text-sm font-bold text-fg">
            {help && !titled ? withHelp(name, help) : name}
            {card.samePerson && (card.samePerson.games > 0
              ? <PersonGames name={name} text={alsoText(card.samePerson)} games={card.samePerson.appearances} />
              : <span className="ml-2 text-xs font-semibold text-fg-subtle">{alsoText(card.samePerson)}</span>)}
            {titled && <span className="ml-2 font-normal text-fg-subtle">{help ? withHelp(card.title, help) : card.title}</span>}
            {stale && <span className="ml-2 rounded-full bg-brand text-on-brand px-2 py-0.5 text-xs font-semibold">novecojis</span>}
          </div>
          <p className="break-words text-xs text-fg-subtle">
            {factsOf(card).map((fact) => <Fragment key={fact}><span className={KEEP_TOGETHER}>{fact}</span>{" · "}</Fragment>)}
            {card.gameId !== null && (
              <>
                <TextLink href={`/admin/speles/${card.gameId}`} title={card.gameLabel ?? undefined} className={cn(KEEP_TOGETHER, "font-semibold text-brand")}>
                  {/* A person's row names the game briefly; a question about the game itself says it all. */}
                  {card.gameLabel === null ? `Spēle ${card.gameId}` : card.input.type === "person" ? `spēle ${whenOf(card.gameLabel)}` : card.gameLabel}
                </TextLink>{" · "}
              </>
            )}
            {card.sourcePage && (
              <>
                <a href={card.sourcePage.url} target="_blank" rel="noreferrer" className={cn("whitespace-nowrap font-semibold text-brand", TEXT_LINK_CLASS)}>
                  {card.sourcePage.label} ↗
                </a>{" · "}
              </>
            )}
            <span className={cn(KEEP_TOGETHER, "text-fg-subtle")}>{showConnection && `${card.connections.join(", ")} · `}№ {card.proposalId}</span>
          </p>
          {card.message && <p className="text-xs text-fg-subtle">{card.message}</p>}
          {card.inStaff?.map((line) => <p key={line} className="text-xs font-semibold text-fg">{line}</p>)}
          {card.duplicates.length > 0 && <p className="text-xs text-fg-subtle">Šis jautājums ir arī citiem pieslēgumiem: atbilde vai noraidījums attiecas uz visiem.</p>}
          {note && <p className="text-xs text-fg-subtle">{note}</p>}
        </div>
        <div className="flex items-center gap-2 md:contents">
          <div className="flex min-w-0 flex-1 items-center gap-2">
            {isRowInput(card.input.type) && <RowInput card={card} options={options} draft={draft} onChange={onChange} label={name} />}
            {newPerson && (
              <button type="button" aria-expanded={fieldsOpen} aria-label={`Labot: ${label}`} onClick={() => setOpen(!fieldsOpen)} className="shrink-0 text-xs font-semibold text-brand underline">
                {fieldsOpen ? "Aizvērt" : "Labot"}
              </button>
            )}
            {card.input.type === "rejectOnly" && <span className="text-xs text-fg-subtle">{card.kind === "reread" ? "Šo var tikai noraidīt: nolasīšana vēlreiz tiks atcelta." : "Šo var tikai noraidīt: nekas netiek mainīts."}</span>}
          </div>
          <div className="flex shrink-0 items-center justify-end gap-2">
            {canApply(card) && (
              <button type="button" aria-label={`${applyLabel(card)}: ${label}`} title={ready ? undefined : "Vispirms izvēlieties atbildi"} disabled={pending || !ready} onClick={onApply} className={APPLY_CLASS}>
                {applyLabel(card)}
              </button>
            )}
            <button type="button" aria-label={`Noraidīt: ${label}`} disabled={pending} onClick={onReject} className={REJECT_CLASS}>Noraidīt</button>
          </div>
        </div>
      </div>
      {canApply(card) && !ready && <p className="mt-1 text-xs text-fg-subtle">Vispirms izvēlieties atbildi</p>}
      {edited && !fieldsOpen && (
        <p className="mt-1 text-xs text-fg-subtle">
          Izveidos: {newPerson.name}{newPerson.kind === "newPlayer" && `, dz. ${newPerson.birthdate}`}, {STATUS_LABELS[newPerson.status]}
        </p>
      )}
      {fieldsOpen && <div className="mt-2"><NewPersonFields draft={newPerson} onChange={onChange} /></div>}
      {ownRoom && (
        <div className="mt-2">
          {card.becomes !== null && card.becomes !== name && <p className="mb-1 break-words text-sm text-fg">Avotā: {card.becomes}</p>}
          <ProposalInput card={card} options={options} draft={draft} pick={null} onChange={onChange} onPick={() => {}} />
        </div>
      )}
      {message && <p role="alert" className="mt-2 text-sm font-semibold text-brand">{message}</p>}
    </li>
  );
}
