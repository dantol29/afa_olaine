"use client";

import { useSearchParams } from "next/navigation";
import type { ReactNode } from "react";

import { AdminSwitch } from "@/components/admin/admin-switch";
import { CountLabel } from "@/components/admin/count-label";
import { HelpTip } from "@/components/admin/help-tip";
import { Busy } from "@/components/admin/spinner";
import { KIND_HELP } from "@/components/admin/sync/kind-help";
import { QuestionRow } from "@/components/admin/sync/question-row";
import type { AnswerOptions } from "@/lib/admin-sync-data";
import type { ProposalCard } from "@/lib/admin-sync/cards";
import type { AnswerDraft } from "@/lib/admin-sync/drafts";
import { newPeopleToMark, personNotes, questionTabs, rowName, type SaveSummary, tabOf } from "@/lib/admin-sync/questions";
import { withSearchParam } from "@/lib/url-state";

// The open questions of «Pārbaude»: a tab for each kind (no switch when there is only one), above the rows (one per question) the bulk actions of the open
// tab and «Saglabāt atbildes», which saves what is answered in every tab. The tab is switched on the
// page (and kept in the address), so nothing entered in another tab is lost.

const TAB_PARAM = "jautajumi";
const SAVE_CLASS = "rounded-lg bg-club-red px-4 py-2 text-sm font-semibold text-white transition hover:bg-club-red-dark disabled:opacity-50";
/**
 * With no state of its own, `replaceState` is taken over by Next's router: the address keeps the tab when the page is
 * read again after a save. (`replaceSearchParam` keeps the router's state, which hides the change from it.)
 */
function selectTab(key: string) {
  const { pathname, search, hash } = window.location;
  window.history.replaceState(null, "", withSearchParam(`${pathname}${search}${hash}`, TAB_PARAM, key));
}

/** Past this many rows «Saglabāt atbildes» is repeated under the list: the admin's main area cannot keep a bar in sight. */
const LONG_LIST = 5;
const BULK_CLASS = "rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm font-semibold text-club-navy disabled:opacity-50";

export function QuestionList({ cards, options, summary, pending, stale, messages, draftOf, onDraft, onApply, onReject, onSave, onCreateAll, general }: {
  cards: ProposalCard[];
  options: AnswerOptions;
  summary: SaveSummary;
  pending: boolean;
  stale: ReadonlySet<number>;
  messages: Readonly<Record<number, { message: string }>>;
  draftOf: (card: ProposalCard) => AnswerDraft | null;
  onDraft: (card: ProposalCard, draft: AnswerDraft | null) => void;
  onApply: (card: ProposalCard) => void;
  onReject: (card: ProposalCard) => void;
  onSave: () => void;
  onCreateAll: (cards: ProposalCard[]) => void;
  /** The last refusal, shown with the actions. */
  general: ReactNode;
}) {
  const wanted = useSearchParams().get(TAB_PARAM);
  const tabs = questionTabs(cards);
  // An emptied tab gives way to the first one that still has questions.
  const active = tabs.find((tab) => tab.key === wanted)?.key ?? tabs[0].key;
  const shown = cards.filter((card) => tabOf(card.kind) === active);
  const notes = personNotes(cards, draftOf, options.players);
  const marks = newPeopleToMark(shown, draftOf, options.players);
  const newOnes = shown.filter((card) => (card.kind === "unknown_opponent" || card.kind === "unknown_venue") && draftOf(card) === null);
  const shownIds = new Set(shown.map((card) => card.proposalId));
  const elsewhere = summary.items.filter((item) => !shownIds.has(item.proposalId)).length;
  const kinds = [...new Set(shown.map((card) => card.kind))];
  const showConnection = new Set(cards.flatMap((card) => card.connections)).size > 1;
  // A save sends every tab's answers, so what it refused or found out of date may be in a tab that is not open.
  const hidden = cards.filter((card) => !shownIds.has(card.proposalId) && (messages[card.proposalId] !== undefined || stale.has(card.proposalId)));

  const saveButton = (
    <button type="button" disabled={pending || summary.items.length === 0} onClick={onSave} className={SAVE_CLASS}>
      {pending ? <Busy>Saglabā...</Busy> : <CountLabel label="Saglabāt atbildes" count={summary.items.length} tone="inherit" />}
    </button>
  );

  return (
    <div>
      {tabs.length > 1 && (
        <AdminSwitch
          label="Jautājumu veidi" active={active}
          items={tabs.map((tab) => ({
            ...tab, attention: true,
            note: hidden.some((card) => tabOf(card.kind) === tab.key) && <span className="ml-1.5 text-xs font-bold text-club-red">jāpārbauda</span>,
          }))}
          onSelect={(key) => selectTab(String(key))}
        />
      )}
      <div role="group" aria-label="Atbilžu saglabāšana" className="mb-3 rounded-xl bg-white p-3 shadow-sm">
        <div className="flex flex-wrap items-center gap-3">
          <span className="inline-flex items-center gap-1">
            {saveButton}
            <HelpTip topic="proposals.saveAnswers" label="Saglabāt atbildes" />
          </span>
          {marks.length > 0 && (
            <span className="inline-flex items-center gap-1">
              <button type="button" disabled={pending} onClick={() => { for (const mark of marks) onDraft(mark.card, mark.draft); }} className={BULK_CLASS}>
                <CountLabel label="Atzīmēt visus kā jaunus" count={marks.length} />
              </button>
              <HelpTip topic="proposals.markAllNew" label="Atzīmēt visus kā jaunus" />
            </span>
          )}
          {newOnes.length > 0 && (
            <span className="inline-flex items-center gap-1">
              <button type="button" disabled={pending} onClick={() => onCreateAll(newOnes)} className={BULK_CLASS}>
                <CountLabel label="Izveidot visus jaunos" count={newOnes.length} />
              </button>
              <HelpTip topic="proposals.createAll" label="Izveidot visus jaunos" />
            </span>
          )}
        </div>
        <p className="mt-1 text-xs text-slate-400">
          {summary.items.length === 0 ? "Vispirms atbildiet vismaz uz vienu jautājumu." : "Saglabāšana ir viss vai nekas."}
          {elsewhere > 0 && ` Tostarp atbildes citās cilnēs: ${elsewhere}.`}
          {summary.unfinished.length > 0 && ` Nepabeigtas atbildes (trūkst datuma vai izvēles): ${summary.unfinished.length}, tās paliks atvērtas.`}
        </p>
        {general}
        {hidden.map((card) => (
          <p key={card.key} className="mt-1 text-sm text-club-navy">
            Jāpārbauda:{" "}
            <button type="button" onClick={() => selectTab(tabOf(card.kind))} className="font-semibold text-club-red underline">
              {tabs.find((tab) => tab.key === tabOf(card.kind))?.label} → {rowName(card)} (№ {card.proposalId})
            </button>
          </p>
        ))}
      </div>
      <p className="mb-2 flex flex-wrap items-center justify-end gap-x-4 gap-y-1 text-xs text-slate-500">
        {kinds.length === 1 && <span className="inline-flex items-center gap-1">Ko nozīmē šie jautājumi <HelpTip topic={KIND_HELP[kinds[0]]} label={shown[0].title} /></span>}
        <span className="inline-flex items-center gap-1">Kā atbildēt <HelpTip topic="proposals.answering" label="Kā atbildēt" /></span>
      </p>
      <ul className="divide-y divide-slate-100 rounded-xl bg-white shadow-sm">
        {shown.map((card) => (
          <QuestionRow
            key={card.key} card={card} showConnection={showConnection} options={options} draft={draftOf(card)} pending={pending} stale={stale.has(card.proposalId)}
            note={notes.get(card.proposalId)} message={messages[card.proposalId]?.message}
            onChange={(draft) => onDraft(card, draft)} onApply={() => onApply(card)} onReject={() => onReject(card)}
          />
        ))}
      </ul>
      {shown.length > LONG_LIST && <div className="mt-3">{saveButton}</div>}
    </div>
  );
}
