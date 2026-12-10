"use client";

import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";

import { applyOne, createAllNew, rejectGroup, saveAnswers } from "@/app/admin/(protected)/ielade/actions";
import { AdminLink } from "@/components/admin/admin-link";
import { ProposalInput } from "@/components/admin/sync/proposal-inputs";
import type { AnswerOptions } from "@/lib/admin-sync-data";
import { canApply, cardReady, type ProposalCard } from "@/lib/admin-sync/cards";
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

export function ProposalsBoard({ cards, options, batch, empty }: { cards: ProposalCard[]; options: AnswerOptions; batch: boolean; empty: string }) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [drafts, setDrafts] = useState<HeldMap<AnswerDraft>>({});
  const [picks, setPicks] = useState<HeldMap<number>>({});
  const [messages, setMessages] = useState<Record<number, ActionOutcome>>({});
  const [general, setGeneral] = useState<ActionOutcome | null>(null);
  const [staleIds, setStaleIds] = useState<number[]>([]);

  /** `answered`: the cards this action answered; they lose their entries when it worked. */
  const run = (work: () => Promise<ActionOutcome>, answered: readonly number[], cardId?: number) => {
    setMessages({});
    setGeneral(null);
    startTransition(async () => {
      const outcome = await work();
      const key = cardId ?? outcome.proposalId;
      if (key !== undefined) setMessages((current) => ({ ...current, [key]: outcome }));
      setGeneral(outcome);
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

  const applyCard = (card: ProposalCard) => {
    const target: Target = picked(card) ?? card;
    run(() => applyOne({ proposalId: target.proposalId, version: target.version, draft: draftOf(card) ?? undefined }), [card.proposalId], card.proposalId);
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

  return (
    <div className="flex flex-col gap-4">
      {batch && cards.length > 0 && (
        <div className="flex flex-wrap items-center gap-3 rounded-xl bg-white p-4 shadow-sm">
          <button type="button" disabled={pending || batchItems.length === 0} onClick={() => run(() => saveAnswers({ items: batchItems }), batchItems.map((item) => item.proposalId))} className={BUTTON_CLASS}>
            {pending ? "Saglabā..." : `Saglabāt atbildes (${batchItems.length})`}
          </button>
          {newOnes.length > 0 && (
            <button
              type="button" disabled={pending} className={QUIET_BUTTON_CLASS}
              onClick={() => run(() => createAllNew({ items: newOnes.map((card) => ({ proposalId: card.proposalId, version: card.version })) }), newOnes.map((card) => card.proposalId))}
            >
              Izveidot visus jaunos
            </button>
          )}
          <span className="text-xs text-slate-400">Saglabāšana ir viss vai nekas: ja kāda atbilde nav derīga, nekas netiek saglabāts. Atbildes bez izvēles paliek atvērtas.</span>
        </div>
      )}
      {general && <p role={general.ok ? "status" : "alert"} className={general.ok ? "text-sm font-semibold text-club-navy" : "text-sm font-semibold text-club-red"}>{general.message}</p>}
      {cards.length === 0 && <p className="rounded-xl bg-white p-8 text-center text-sm text-slate-400 shadow-sm">{empty}</p>}
      {cards.map((card) => {
        const message = messages[card.proposalId];
        const draft = draftOf(card);
        const pick = pickOf(card);
        const label = `${card.title} № ${card.proposalId}`;
        return (
          <section key={card.key} className="rounded-xl bg-white p-5 shadow-sm" aria-label={label}>
            <div className="flex flex-wrap items-baseline justify-between gap-2">
              <h3 className="text-sm font-bold text-club-navy">
                {card.title}
                {stale.has(card.proposalId) && <span className="ml-2 rounded-full bg-club-red px-2 py-0.5 text-xs font-semibold text-white">{STALE_TEXT}</span>}
              </h3>
              <span className="text-xs text-slate-400">{card.connections.join(", ")} · № {card.proposalId}</span>
            </div>
            <p className="mt-1 text-xs text-slate-500">{card.message}</p>
            {card.gameId !== null && (
              <p className="mt-1 text-xs">
                <AdminLink href={`/admin/speles/${card.gameId}`} className="font-semibold text-club-red hover:underline">{card.gameLabel ?? `Spēle ${card.gameId}`}</AdminLink>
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
                <button type="button" aria-label={`Piemērot: ${label}`} disabled={pending || !cardReady(card, draft, pick)} onClick={() => applyCard(card)} className={BUTTON_CLASS}>
                  Piemērot
                </button>
              )}
              <button type="button" aria-label={`Noraidīt: ${label}`} disabled={pending || (card.input.type === "pick" && pick === null)} onClick={() => rejectCard(card)} className={QUIET_BUTTON_CLASS}>
                Noraidīt
              </button>
              {card.input.type === "pick" && <span className="text-xs text-slate-400">«Noraidīt» attiecas uz izvēlēto vērtību.</span>}
            </div>
            {message && <p role={message.ok ? "status" : "alert"} className={message.ok ? "mt-2 text-sm font-semibold text-club-navy" : "mt-2 text-sm font-semibold text-club-red"}>{message.message}</p>}
          </section>
        );
      })}
    </div>
  );
}
