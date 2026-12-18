"use client";

import { unstable_rethrow, useRouter } from "next/navigation";
import { useState, useTransition } from "react";

import { applyOne, createAllNew, rejectGroup, saveAnswers } from "@/app/admin/(protected)/ielade/actions";
import { TEXT_LINK_CLASS, TextLink } from "@/components/admin/text-link";
import { ConfirmDialog } from "@/components/admin/confirm-dialog";
import { NO_ANSWER_TEXT, useConfirmStep } from "@/components/admin/confirmed-action";
import { DisabledReason } from "@/components/admin/disabled-reason";
import { Busy } from "@/components/admin/spinner";
import { useLeaveGuard } from "@/components/admin/unsaved-changes";
import { announceSaved } from "@/components/admin/saved-notice";
import { FinishButton } from "@/components/admin/sync/finish-button";
import { KIND_HELP } from "@/components/admin/sync/kind-help";
import { ProposalInput } from "@/components/admin/sync/proposal-inputs";
import { ProtocolDifference } from "@/components/admin/sync/protocol-diff";
import { QuestionList } from "@/components/admin/sync/question-list";
import { HelpTip } from "@/components/admin/help-tip";
import { cn } from "@/lib/utils";
import { similarRecords } from "@/lib/admin-sync/similar";
import type { AnswerOptions } from "@/lib/admin-sync-data";
import { applyChanges, applyEffects, protocolMember } from "@/lib/admin-sync/answer-text";
import { saveSummary, type SaveSummary } from "@/lib/admin-sync/questions";
import { applyLabel, canApply, cardReady, type CardSubject, type ProposalCard } from "@/lib/admin-sync/cards";
import { type AnswerDraft, dropAnswered, hold, type HeldMap, liveValue, staleCards } from "@/lib/admin-sync/drafts";
import type { ActionOutcome } from "@/lib/admin-sync/outcome";
import type { SeenQuestion } from "@/lib/sync/proposals/answer";

// The open questions (Pārbaude) as rows in tabs, or the suggestions (Ieteikumi) as cards. Each has its own «Piemērot»
// and «Noraidīt»; on Pārbaude the answers can also be saved together («Saglabāt atbildes»), all or nothing, and the new
// opponents, venues and people created at once. A refused or out-of-date answer shows its message, keeps what was
// entered on the cards that did not change and marks the changed ones «novecojis»; the screen reloads so a card shows
// the proposal as it is now.

const BUTTON_CLASS = "rounded-lg bg-brand text-on-brand px-4 py-2 text-sm font-semibold transition hover:bg-brand-strong disabled:opacity-50";
const QUIET_BUTTON_CLASS = "rounded-lg border border-line-strong bg-surface px-3 py-2 text-sm font-semibold text-fg disabled:opacity-50";
const STALE_TEXT = "novecojis";

type Target = { proposalId: number; version: string; samePerson?: SeenQuestion[] };

export function ProposalsBoard({ cards, options, batch, empty, inSteps = false, finishHref }: {
  cards: ProposalCard[]; options: AnswerOptions; batch: boolean; empty: string;
  /** In the connect steps: what comes next is on the page, so a save only says what it saved. */
  inSteps?: boolean;
  /** The last list of the connect steps: where «Pabeigt» under it leads. */
  finishHref?: string;
}) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [drafts, setDrafts] = useState<HeldMap<AnswerDraft>>({});
  const [picks, setPicks] = useState<HeldMap<number>>({});
  const [messages, setMessages] = useState<Record<number, ActionOutcome>>({});
  const [general, setGeneral] = useState<ActionOutcome | null>(null);
  const [staleIds, setStaleIds] = useState<number[]>([]);
  // How many questions the action at work answers; one transaction, so there is no part done to show.
  const [savingCount, setSavingCount] = useState(0);
  const savingText = `Saglabā atbildes: ${savingCount}…`;
  const refusal = general && !general.ok ? general.message : null;
  const rejecting = useConfirmStep<ProposalCard>(pending, refusal);
  const applying = useConfirmStep<{ card: ProposalCard; target: Target; draft: AnswerDraft | null; picked: string | null; pick: number | null }>(pending, refusal);
  const creating = useConfirmStep<ProposalCard[]>(pending, refusal);
  const saving = useConfirmStep<SaveSummary>(pending, refusal);
  // Cards that went out of date are shown anew below: the window then only closes, nothing is sent again.
  const spent = (error: string | null) => (general?.stale ? error : null);

  /** `answered`: the cards this action answered; they lose their entries when it worked. */
  const run = (work: () => Promise<ActionOutcome>, answered: readonly number[], cardId?: number) => {
    setMessages({});
    setGeneral(null);
    setSavingCount(answered.length);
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
      if (outcome.ok) announceSaved(inSteps ? `Atbildes saglabātas: ${answered.length}.` : outcome.message);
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
    applying.ask({ card, target: { proposalId, version, samePerson: card.samePerson?.questions }, draft: draftOf(card), picked: member?.valueText ?? null, pick: member?.proposalId ?? null });
  };

  // «Noraidīt» settles the whole card: every connection that asks the same, each with its own version; a disagreement
  // rejects only the value picked.
  const rejectCard = (card: ProposalCard) => {
    const own: Target = { proposalId: card.proposalId, version: card.version, samePerson: card.samePerson?.questions };
    const targets: Target[] = card.input.type === "pick" ? [picked(card) ?? card] : [own, ...card.duplicates];
    run(() => rejectGroup({ items: targets.map(({ proposalId, version, samePerson }) => ({ proposalId, version, samePerson })) }), [card.proposalId], card.proposalId);
  };

  // What «Saglabāt atbildes» would send: the questions with a complete answer, in whatever tab.
  const summary = saveSummary(cards, draftOf, options);
  const stale = new Set(staleCards(cards, { ...drafts, ...picks }, staleIds));
  // In the steps, ticked answers live only on the page: a reload or a link away is asked about while there are any.
  const entered = cards.filter((card) => draftOf(card) !== null || pickOf(card) !== null).length;
  useLeaveGuard(() => (!inSteps || entered === 0 ? null : [{ label: "Atbildes", before: "", after: `ievadītas, bet nesaglabātas: ${entered}` }]), pending);
  const holdDraft = (card: ProposalCard, next: AnswerDraft | null) => setDrafts((current) => hold(current, card.proposalId, card.version, next));
  const askReject = (card: ProposalCard) => { setGeneral(null); rejecting.ask(card); };

  return (
    <div className="flex flex-col gap-4">
      {inSteps && pending && <p role="status" className="text-sm font-semibold text-fg"><Busy className="text-warning">{savingText}</Busy></p>}
      {(!batch || cards.length === 0) && general && <p role="alert" className="text-sm font-semibold text-brand">{general.message}</p>}
      {cards.length === 0 && <p className="rounded-xl bg-surface p-8 text-center text-sm text-fg-subtle shadow-sm">{empty}</p>}
      {batch && cards.length > 0 && (
        <QuestionList
          cards={cards} options={options} summary={summary} pending={pending} stale={stale} messages={messages}
          draftOf={draftOf} onDraft={holdDraft} onApply={askApply} onReject={askReject}
          onSave={() => { setGeneral(null); saving.ask(summary); }}
          onCreateAll={(newOnes) => { setGeneral(null); creating.ask(newOnes); }}
          general={general && <p role="alert" className="mt-2 text-sm font-semibold text-brand">{general.message}</p>}
        />
      )}
      {finishHref !== undefined && <FinishButton href={finishHref} left={cards.length} unsaved={entered} disabled={pending} />}
      {!batch && cards.length > 0 && (
        <p className="-mb-2 flex items-center gap-1 self-end text-xs text-fg-subtle">Kā atbildēt <HelpTip topic="proposals.answering" label="Kā atbildēt" /></p>
      )}
      {!batch && cards.map((card) => {
        const message = messages[card.proposalId];
        const draft = draftOf(card);
        const pick = pickOf(card);
        const label = `${card.title} № ${card.proposalId}`;
        const protocol = protocolMember(card, pick);
        return (
          <section key={card.key} className="rounded-xl bg-surface p-5 shadow-sm" aria-label={label}>
            <div className="flex flex-wrap items-baseline justify-between gap-2">
              <h3 className="text-sm font-bold text-fg">
                <span className="whitespace-nowrap">{card.title} <HelpTip topic={KIND_HELP[card.kind]} label={card.title} /></span>
                {stale.has(card.proposalId) && <span className="ml-2 rounded-full bg-brand text-on-brand px-2 py-0.5 text-xs font-semibold">{STALE_TEXT}</span>}
              </h3>
              <span className="text-xs text-fg-subtle">{card.connections.join(", ")} · № {card.proposalId}</span>
            </div>
            {card.subject && <Subject subject={card.subject} />}
            {card.message && <p className="mt-1 text-xs text-fg-subtle">{card.message}</p>}
            {card.context && <p className="mt-1 text-xs text-fg-subtle">{card.context}</p>}
            {(card.gameId !== null || card.sourcePage) && (
              <p className="mt-1 text-xs">
                {card.gameId !== null && <TextLink href={`/admin/speles/${card.gameId}`} className="font-semibold text-brand">{card.gameLabel ?? `Spēle ${card.gameId}`}</TextLink>}
                {card.gameId !== null && card.sourcePage && <span className="text-fg-subtle"> · </span>}
                {card.sourcePage && (
                  <a href={card.sourcePage.url} target="_blank" rel="noreferrer" className={cn("whitespace-nowrap font-semibold text-brand", TEXT_LINK_CLASS)}>{card.sourcePage.label} ↗</a>
                )}
              </p>
            )}
            {card.seen && <p className="mt-1 text-xs text-fg-subtle">Avots redzēja: {card.seen}</p>}
            {protocol && <ProtocolDifference diff={protocol.diff} connection={card.input.type === "pick" ? protocol.connection : null} />}
            {!protocol && (card.was !== null || card.becomes !== null) && (
              <dl className="mt-3 grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-sm">
                {card.was !== null && <><dt className="text-fg-subtle">Bija</dt><dd className="break-all text-fg">{card.was}</dd></>}
                {card.becomes !== null && <><dt className="text-fg-subtle">{card.was === null ? "Avotā" : "Kļūs"}</dt><dd className="break-all text-fg">{card.becomes}</dd></>}
              </dl>
            )}
            <div className="mt-3">
              <ProposalInput
                card={card} options={options} draft={draft} pick={pick}
                onChange={(next) => holdDraft(card, next)}
                onPick={(proposalId) => setPicks((current) => hold(current, card.proposalId, card.version, proposalId))}
              />
            </div>
            {card.input.type === "rejectOnly" && <p className="mt-3 text-xs text-fg-subtle">Šo jautājumu var tikai noraidīt: nekas netiek mainīts.</p>}
            {card.duplicates.length > 0 && <p className="mt-2 text-xs text-fg-subtle">Šis jautājums ir arī citiem pieslēgumiem: atbilde vai noraidījums attiecas uz visiem.</p>}
            <div className="mt-4 flex flex-wrap items-center gap-3">
              {canApply(card) && (
                <button type="button" aria-label={`${applyLabel(card)}: ${label}`} disabled={pending || !cardReady(card, draft, pick)} onClick={() => askApply(card)} className={BUTTON_CLASS}>
                  {applyLabel(card)}
                </button>
              )}
              <button type="button" aria-label={`Noraidīt: ${label}`} disabled={pending || (card.input.type === "pick" && pick === null)} onClick={() => askReject(card)} className={QUIET_BUTTON_CLASS}>
                Noraidīt
              </button>
              {card.input.type === "pick" && <span className="text-xs text-fg-subtle">«Noraidīt» attiecas uz izvēlēto vērtību.</span>}
              <DisabledReason text={(canApply(card) || card.input.type === "pick") && !cardReady(card, draft, pick) && (card.input.type === "pick" ? "Vispirms izvēlieties vērtību" : "Vispirms izvēlieties atbildi")} />
            </div>
            {message && <p role="alert" className="mt-2 text-sm font-semibold text-brand">{message.message}</p>}
          </section>
        );
      })}
      <ConfirmDialog
        {...applying.dialogState}
        title="Piemērot?"
        confirmLabel="Piemērot"
        blocked={spent(applying.dialogState.error)}
        changes={applying.asked ? applyChanges(applying.asked.card, applying.asked.draft, applying.asked.picked, options, applying.asked.pick) : undefined}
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
        {rejecting.asked?.kind === "reread" ? <p>Atkārtota nolasīšana tiks atcelta: nākamā ielāde šo spēli vēlreiz nelasīs. Atvērt no jauna var sadaļā «Ieteikumi» → «Slēgtie».</p> : <p>Nekas netiek mainīts. To pašu ar tādu pašu saturu vairs nejautās; atvērt no jauna var sadaļā «Ieteikumi» → «Slēgtie».</p>}
      </ConfirmDialog>
      <ConfirmDialog
        {...creating.dialogState}
        title={creating.asked?.some((card) => similarRecords(card, options).length > 0) ? "Izveidot arī līdzīgos?" : "Izveidot visus jaunos?"}
        pendingLabel={savingText}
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
          {creating.asked?.map((card) => {
            const similar = similarRecords(card, options);
            return (
              <li key={card.key}>
                {card.kind === "unknown_venue" ? "vieta" : "pretinieks"}: {card.becomes ?? "—"}
                {similar.length > 0 && <span className="block text-xs text-fg-subtle">līdzīgi: {similar.map((record) => record.name).join(", ")}</span>}
              </li>
            );
          })}
        </ul>
      </ConfirmDialog>
      <ConfirmDialog
        {...saving.dialogState}
        title={`Saglabāt atbildes (${saving.asked?.items.length ?? 0})?`}
        pendingLabel={savingText}
        confirmLabel="Saglabāt"
        blocked={spent(saving.dialogState.error)}
        siteEffects={saving.asked ? [...new Set(saving.asked.items.flatMap((item) => {
          const card = cards.find((candidate) => candidate.proposalId === item.proposalId);
          return card ? applyEffects(card, item.draft) : [];
        }))] : undefined}
        onConfirm={() => {
          const asked = saving.asked;
          if (asked) run(() => saveAnswers({ items: asked.items }), asked.items.map((item) => item.proposalId));
        }}
      >
        {saving.asked && <SavedList title="Tiks izveidoti" lines={saving.asked.created} />}
        {saving.asked && <SavedList title="Pārējās atbildes" lines={saving.asked.other} />}
        {saving.asked && saving.asked.unfinished.length > 0 && <p>Nepabeigtas atbildes netiek saglabātas: {saving.asked.unfinished.length}.</p>}
      </ConfirmDialog>
    </div>
  );
}

function SavedList({ title, lines }: { title: string; lines: SaveSummary["created"] }) {
  if (lines.length === 0) return null;
  return (
    <div>
      <p className="font-semibold">{title} ({lines.length}):</p>
      <ul className="max-h-[40vh] list-disc overflow-y-auto pl-5">{lines.map((line) => <li key={line.proposalId} className="break-words">{line.text}</li>)}</ul>
    </div>
  );
}

/** What a card is about, for the window: its title and whom or what it names. */
function cardName(card: ProposalCard): string {
  // A protocol replacement is told by the list of differences, not by its counts.
  return [card.title, card.protocol ? null : card.subject?.name ?? card.becomes ?? card.gameLabel].filter(Boolean).join(": ");
}

function Subject({ subject }: { subject: CardSubject }) {
  return (
    <div className="mt-2">
      {subject.name && <p className="text-lg font-bold text-fg">{subject.name}</p>}
      {subject.facts.length > 0 && <p className="text-sm text-fg-muted">{subject.facts.join(" · ")}</p>}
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
