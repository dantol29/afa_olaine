"use client";

import { unstable_rethrow, useRouter } from "next/navigation";
import { useState, useTransition } from "react";

import { applyOne, createAllNew, rejectGroup, saveAnswers } from "@/app/admin/(protected)/ielade/actions";
import { CountLabel } from "@/components/admin/count-label";
import { TextLink } from "@/components/admin/text-link";
import { ConfirmDialog } from "@/components/admin/confirm-dialog";
import { NO_ANSWER_TEXT, useConfirmStep } from "@/components/admin/confirmed-action";
import { DisabledReason } from "@/components/admin/disabled-reason";
import { announceSaved } from "@/components/admin/saved-notice";
import { ProposalInput } from "@/components/admin/sync/proposal-inputs";
import { HelpTip } from "@/components/admin/help-tip";
import type { AnswerOptions } from "@/lib/admin-sync-data";
import { applyChanges, applyEffects } from "@/lib/admin-sync/answer-text";
import { canApply, cardReady, type CardSubject, type ProposalCard } from "@/lib/admin-sync/cards";
import type { HelpKey } from "@/lib/admin-help-texts";
import type { ProposalKind } from "@/lib/sync/types";
import { type AnswerDraft, dropAnswered, hold, type HeldMap, liveValue, staleCards } from "@/lib/admin-sync/drafts";
import type { ActionOutcome } from "@/lib/admin-sync/outcome";

// The open questions (Pārbaude) or suggestions (Ieteikumi) as cards. Every card has its own «Piemērot» and «Noraidīt»;
// on Pārbaude the answers can also be saved together («Saglabāt»), all or nothing, and the new opponents and venues
// created at once. A refused or out-of-date answer shows its message, keeps what was entered on the cards that did not
// change and marks the changed ones «novecojis»; the screen reloads so a card shows the proposal as it is now.

const BUTTON_CLASS = "rounded-lg bg-club-red px-4 py-2 text-sm font-semibold text-white transition hover:bg-club-red-dark disabled:opacity-50";
const QUIET_BUTTON_CLASS = "rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm font-semibold text-club-navy disabled:opacity-50";
const STALE_TEXT = "novecojis";

type Target = { proposalId: number; version: string };

/** The «?» of a card says what its kind of question or suggestion means. */
const KIND_HELP: Record<ProposalKind, HelpKey> = {
  manual_differs: "suggestion.manualDiffers", late_change: "suggestion.lateChange", sources_disagree: "suggestion.sourcesDisagree",
  protocol_changed: "suggestion.protocol", game_missing: "suggestion.gameMissing", logo_manual: "suggestion.logo",
  unknown_opponent: "question.opponent", looks_like_us: "question.opponent", id_conflict: "question.idConflict",
  unknown_venue: "question.venue", our_team_unknown: "question.ourTeam", unknown_person: "question.person", side_unknown: "question.side",
  same_game: "question.sameGame", no_time: "question.newGameData", no_venue: "question.newGameData", new_game_variant: "question.newGameData",
  roster_missing: "question.rejectOnly", reread: "question.rejectOnly", same_time: "question.rejectOnly",
};

export function ProposalsBoard({ cards, options, batch, empty }: { cards: ProposalCard[]; options: AnswerOptions; batch: boolean; empty: string }) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [drafts, setDrafts] = useState<HeldMap<AnswerDraft>>({});
  const [picks, setPicks] = useState<HeldMap<number>>({});
  const [messages, setMessages] = useState<Record<number, ActionOutcome>>({});
  const [general, setGeneral] = useState<ActionOutcome | null>(null);
  const [staleIds, setStaleIds] = useState<number[]>([]);
  const refusal = general && !general.ok ? general.message : null;
  const rejecting = useConfirmStep<ProposalCard>(pending, refusal);
  const applying = useConfirmStep<{ card: ProposalCard; target: Target; draft: AnswerDraft | null; picked: string | null }>(pending, refusal);
  const creating = useConfirmStep<ProposalCard[]>(pending, refusal);
  const saving = useConfirmStep<{ items: (Target & { draft: AnswerDraft | null })[]; answered: number[]; lines: string[] }>(pending, refusal);
  // Cards that went out of date are shown anew below: the window then only closes, nothing is sent again.
  const spent = (error: string | null) => (general?.stale ? error : null);

  /** `answered`: the cards this action answered; they lose their entries when it worked. */
  const run = (work: () => Promise<ActionOutcome>, answered: readonly number[], cardId?: number) => {
    setMessages({});
    setGeneral(null);
    startTransition(async () => {
      let outcome: ActionOutcome;
      try {
        outcome = await work();
      } catch (thrown) {
        unstable_rethrow(thrown);
        outcome = { ok: false, stale: true, message: NO_ANSWER_TEXT };
      }
      const key = cardId ?? outcome.proposalId;
      // A success is told by the shared notice (the card goes away with the reload); a refusal stays by the card.
      if (outcome.ok) announceSaved(outcome.message);
      else {
        if (key !== undefined) setMessages((current) => ({ ...current, [key]: outcome }));
        setGeneral(outcome);
      }
      setStaleIds(outcome.staleIds ?? []);
      if (outcome.ok) {
        setDrafts((current) => dropAnswered(current, answered));
        setPicks((current) => dropAnswered(current, answered));
      }
      if (outcome.ok || outcome.stale) router.refresh();
    });
  };

  const draftOf = (card: ProposalCard) => liveValue(drafts, card);
  const pickOf = (card: ProposalCard) => liveValue(picks, card);
  const picked = (card: ProposalCard) => (card.input.type === "pick" ? card.input.members.find((member) => member.proposalId === pickOf(card)) : undefined);

  // What is asked about is what gets sent: the card, the member picked and the answer as they are now.
  const askApply = (card: ProposalCard) => {
    setGeneral(null);
    const member = picked(card);
    const { proposalId, version } = member ?? card;
    applying.ask({ card, target: { proposalId, version }, draft: draftOf(card), picked: member?.valueText ?? null });
  };

  // «Noraidīt» settles the whole card: every connection that asks the same, each with its own version; a disagreement
  // rejects only the value picked.
  const rejectCard = (card: ProposalCard) => {
    const targets: Target[] = card.input.type === "pick" ? [picked(card) ?? card] : [card, ...card.duplicates];
    run(() => rejectGroup({ items: targets.map(({ proposalId, version }) => ({ proposalId, version })) }), [card.proposalId], card.proposalId);
  };

  // The cards with a complete answer that needs a choice: what «Saglabāt» sends.
  const batchItems = cards.flatMap((card) => {
    const draft = draftOf(card);
    const needsChoice = card.input.type !== "plain" && card.input.type !== "pick" && card.input.type !== "rejectOnly";
    return needsChoice && cardReady(card, draft, null) ? [{ proposalId: card.proposalId, version: card.version, draft }] : [];
  });
  const newOnes = cards.filter((card) => (card.kind === "unknown_opponent" || card.kind === "unknown_venue") && draftOf(card) === null);
  const stale = new Set(staleCards(cards, { ...drafts, ...picks }, staleIds));

  const askSaveAnswers = () => {
    setGeneral(null);
    const answered = batchItems.map((item) => item.proposalId);
    const lines = cards.filter((card) => answered.includes(card.proposalId)).map((card) => `${cardName(card)} (№ ${card.proposalId})`);
    saving.ask({ items: batchItems, answered, lines });
  };

  return (
    <div className="flex flex-col gap-4">
      {batch && cards.length > 0 && (
        <div className="flex flex-wrap items-center gap-3 rounded-xl bg-white p-4 shadow-sm">
          <span className="inline-flex items-center gap-1">
            <button type="button" disabled={pending || batchItems.length === 0} onClick={askSaveAnswers} className={BUTTON_CLASS}>
              {pending ? "Saglabā..." : <CountLabel label="Saglabāt atbildes" count={batchItems.length} tone="inherit" />}
            </button>
            <HelpTip topic="proposals.saveAnswers" label="Saglabāt atbildes" />
          </span>
          <DisabledReason text={batchItems.length === 0 && "Vispirms atbildiet vismaz uz vienu jautājumu"} />
          {newOnes.length > 0 && (
            <span className="inline-flex items-center gap-1">
              <button
                type="button" disabled={pending} className={QUIET_BUTTON_CLASS}
                onClick={() => { setGeneral(null); creating.ask(newOnes); }}
              >
                Izveidot visus jaunos
              </button>
              <HelpTip topic="proposals.createAll" label="Izveidot visus jaunos" />
            </span>
          )}
          <span className="text-xs text-slate-400">Saglabāšana ir viss vai nekas: ja kāda atbilde nav derīga, nekas netiek saglabāts. Atbildes bez izvēles paliek atvērtas.</span>
        </div>
      )}
      {general && <p role="alert" className="text-sm font-semibold text-club-red">{general.message}</p>}
      {cards.length === 0 && <p className="rounded-xl bg-white p-8 text-center text-sm text-slate-400 shadow-sm">{empty}</p>}
      {cards.length > 0 && (
        <p className="-mb-2 flex items-center gap-1 self-end text-xs text-slate-500">Kā atbildēt <HelpTip topic="proposals.answering" label="Kā atbildēt" /></p>
      )}
      {cards.map((card) => {
        const message = messages[card.proposalId];
        const draft = draftOf(card);
        const pick = pickOf(card);
        const label = `${card.title} № ${card.proposalId}`;
        return (
          <section key={card.key} className="rounded-xl bg-white p-5 shadow-sm" aria-label={label}>
            <div className="flex flex-wrap items-baseline justify-between gap-2">
              <h3 className="text-sm font-bold text-club-navy">
                {card.title} <HelpTip topic={KIND_HELP[card.kind]} label={card.title} />
                {stale.has(card.proposalId) && <span className="ml-2 rounded-full bg-club-red px-2 py-0.5 text-xs font-semibold text-white">{STALE_TEXT}</span>}
              </h3>
              <span className="text-xs text-slate-400">{card.connections.join(", ")} · № {card.proposalId}</span>
            </div>
            {card.subject && <Subject subject={card.subject} />}
            {card.message && <p className="mt-1 text-xs text-slate-500">{card.message}</p>}
            {card.gameId !== null && (
              <p className="mt-1 text-xs">
                <TextLink href={`/admin/speles/${card.gameId}`} className="font-semibold text-club-red">{card.gameLabel ?? `Spēle ${card.gameId}`}</TextLink>
              </p>
            )}
            {(card.was !== null || card.becomes !== null) && (
              <dl className="mt-3 grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-sm">
                {card.was !== null && <><dt className="text-slate-400">Bija</dt><dd className="break-all text-club-navy">{card.was}</dd></>}
                {card.becomes !== null && <><dt className="text-slate-400">{card.was === null ? "Avotā" : "Kļūs"}</dt><dd className="break-all text-club-navy">{card.becomes}</dd></>}
              </dl>
            )}
            <div className="mt-3">
              <ProposalInput
                card={card} options={options} draft={draft} pick={pick}
                onChange={(next) => setDrafts((current) => hold(current, card.proposalId, card.version, next))}
                onPick={(proposalId) => setPicks((current) => hold(current, card.proposalId, card.version, proposalId))}
              />
            </div>
            {card.input.type === "rejectOnly" && <p className="mt-3 text-xs text-slate-400">Šo jautājumu var tikai noraidīt: nekas netiek mainīts.</p>}
            {card.duplicates.length > 0 && <p className="mt-2 text-xs text-slate-400">Šis jautājums ir arī citiem pieslēgumiem: atbilde vai noraidījums attiecas uz visiem.</p>}
            <div className="mt-4 flex flex-wrap items-center gap-3">
              {canApply(card) && (
                <button type="button" aria-label={`Piemērot: ${label}`} disabled={pending || !cardReady(card, draft, pick)} onClick={() => askApply(card)} className={BUTTON_CLASS}>
                  Piemērot
                </button>
              )}
              <button type="button" aria-label={`Noraidīt: ${label}`} disabled={pending || (card.input.type === "pick" && pick === null)} onClick={() => { setGeneral(null); rejecting.ask(card); }} className={QUIET_BUTTON_CLASS}>
                Noraidīt
              </button>
              {card.input.type === "pick" && <span className="text-xs text-slate-400">«Noraidīt» attiecas uz izvēlēto vērtību.</span>}
              <DisabledReason text={(canApply(card) || card.input.type === "pick") && !cardReady(card, draft, pick) && (card.input.type === "pick" ? "Vispirms izvēlieties vērtību" : "Vispirms izvēlieties atbildi")} />
            </div>
            {message && <p role="alert" className="mt-2 text-sm font-semibold text-club-red">{message.message}</p>}
          </section>
        );
      })}
      <ConfirmDialog
        {...applying.dialogState}
        title="Piemērot?"
        confirmLabel="Piemērot"
        blocked={spent(applying.dialogState.error)}
        changes={applying.asked ? applyChanges(applying.asked.card, applying.asked.draft, applying.asked.picked, options) : undefined}
        siteEffects={applying.asked ? applyEffects(applying.asked.card, applying.asked.draft) : undefined}
        onConfirm={() => {
          const asked = applying.asked;
          if (asked) run(() => applyOne({ ...asked.target, draft: asked.draft ?? undefined }), [asked.card.proposalId], asked.card.proposalId);
        }}
      >
        {applying.asked && <p className="font-semibold">{cardName(applying.asked.card)}</p>}
        {applying.asked?.card.gameLabel && <p>{applying.asked.card.gameLabel}</p>}
      </ConfirmDialog>
      <ConfirmDialog
        {...rejecting.dialogState}
        title="Noraidīt?"
        confirmLabel="Noraidīt"
        blocked={spent(rejecting.dialogState.error)}
        danger
        onConfirm={() => { if (rejecting.asked) rejectCard(rejecting.asked); }}
      >
        {rejecting.asked && <p className="font-semibold">{cardName(rejecting.asked)}</p>}
        {rejecting.asked?.input.type === "pick" && <p>Tiek noraidīta tikai izvēlētā vērtība: {picked(rejecting.asked)?.valueText}.</p>}
        {rejecting.asked && <NotCreated card={rejecting.asked} />}
        <p>Nekas netiek mainīts. To pašu ar tādu pašu saturu vairs nejautās; atvērt no jauna var sadaļā «Ieteikumi» → «Slēgtie».</p>
      </ConfirmDialog>
      <ConfirmDialog
        {...creating.dialogState}
        title="Izveidot visus jaunos?"
        confirmLabel="Izveidot"
        blocked={spent(creating.dialogState.error)}
        onConfirm={() => {
          if (!creating.asked) return;
          const items = creating.asked.map(({ proposalId, version }) => ({ proposalId, version }));
          run(() => createAllNew({ items }), creating.asked.map((card) => card.proposalId));
        }}
      >
        <p>Tiks izveidoti jauni ieraksti (vienāds nosaukums — vienreiz). Cilvēki šādi netiek veidoti.</p>
        <ul className="list-disc pl-5">
          {creating.asked?.map((card) => <li key={card.key}>{card.kind === "unknown_venue" ? "vieta" : "pretinieks"}: {card.becomes ?? "—"}</li>)}
        </ul>
      </ConfirmDialog>
      <ConfirmDialog
        {...saving.dialogState}
        title={`Saglabāt atbildes (${saving.asked?.items.length ?? 0})?`}
        confirmLabel="Saglabāt"
        blocked={spent(saving.dialogState.error)}
        onConfirm={() => {
          const asked = saving.asked;
          if (asked) run(() => saveAnswers({ items: asked.items }), asked.answered);
        }}
      >
        <ul className="list-disc pl-5">{saving.asked?.lines.map((line) => <li key={line}>{line}</li>)}</ul>
      </ConfirmDialog>
    </div>
  );
}

/** What a card is about, for the window: its title and whom or what it names. */
function cardName(card: ProposalCard): string {
  return [card.title, card.subject?.name ?? card.becomes ?? card.gameLabel].filter(Boolean).join(": ");
}

function Subject({ subject }: { subject: CardSubject }) {
  return (
    <div className="mt-2">
      {subject.name && <p className="text-lg font-bold text-club-navy">{subject.name}</p>}
      {subject.facts.length > 0 && <p className="text-sm text-slate-700">{subject.facts.join(" · ")}</p>}
    </div>
  );
}

/** What «Noraidīt» of a question a new game waits for leaves out. */
function NotCreated({ card }: { card: ProposalCard }) {
  if (card.kind === "our_team_unknown") return <p className="font-semibold">Kamēr komanda nav norādīta, no šī avota netiks izveidota neviena spēle.</p>;
  if (!card.notCreated) return null;
  const { games } = card.notCreated;
  if (games?.length === 0) return <p>Neviena jauna spēle no šī jautājuma nav atkarīga.</p>;
  return (
    <div>
      {games === null ? <p className="font-semibold">Jaunās spēles, kas gaida šo atbildi, netiks izveidotas.</p> : (
        <>
          <p className="font-semibold">Šīs spēles netiks izveidotas ({games.length}):</p>
          <ul className="max-h-48 list-disc overflow-y-auto pl-5">{games.map((game) => <li key={game}>{game}</li>)}</ul>
        </>
      )}
      <p className="mt-1">Tā būs, kamēr avots raksta to pašu un trūkstošais nav ierakstīts ar roku.</p>
    </div>
  );
}
