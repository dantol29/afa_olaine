// The steps of connecting a source (Ielāde → pieslēgt): Saite → Pretinieki → Vietas → Spēles → Cilvēki. Nothing of
// it is stored: the step is read from the questions of the connection and the loads that read it, so leaving and
// coming back, or a server restart, lands on the same step. Pure.
import { tabOf } from "@/lib/admin-sync/questions";
import { type BlockingQuestion, GAME_BLOCKING_KINDS, gamesOf, type WaitingGames, waitingGames } from "@/lib/admin-sync/waiting-games";
import type { ProposalKind } from "@/lib/sync/types";

export const CONNECT_STEPS = [
  { step: 1, label: "Saite" },
  { step: 2, label: "Pretinieki" },
  { step: 3, label: "Vietas" },
  { step: 4, label: "Spēles" },
  { step: 5, label: "Cilvēki" },
] as const;

export type ConnectStep = (typeof CONNECT_STEPS)[number]["step"];

/** The step whose list answers a question; null for the kinds left to the ordinary questions page. */
export function stepOfKind(kind: string): 2 | 3 | 5 | null {
  const tab = tabOf(kind as ProposalKind);
  if (tab === "pretinieki" || tab === "komanda") return 2;
  if (tab === "vietas") return 3;
  return tab === "cilveki" ? 5 : null;
}

/** `person`: who a «who is it?» question is about; it is asked again for every game the person is in. */
export type ConnectQuestion = BlockingQuestion & { createdAt: number; person?: string | null };

/** One load of the connection (its row in a run). `good`: it read the list and could write. */
export type ConnectLoad = { status: string; startedAt: number; finishedAt: number | null; good: boolean };

/** Answered and left of one step's questions; the same question asked again, and one person's, count once. */
export type StepCount = { answered: number; total: number };

export type ConnectState = {
  step: ConnectStep;
  counts: Record<2 | 3 | 5, StepCount>;
  /** Games that wait only for a load (step 4). */
  waiting: WaitingGames | null;
  /** Games a rejected opponent or venue keeps from being made. */
  notCreated: number;
  /** «Which team is ours» was rejected: no game of this source is made. */
  noTeam: boolean;
  /** The last load did not read everything: to be told, with a retry. */
  trouble: "error" | "partial" | "interrupted" | null;
};

const isBlocking = (kind: string) => (GAME_BLOCKING_KINDS as readonly string[]).includes(kind);
/** An answer given through another connection closes this one's question as out of date, at the same moment. */
function answeredElsewhere(questions: readonly ConnectQuestion[]): (question: ConnectQuestion) => boolean {
  const moments = new Set(questions.filter((q) => q.status === "applied").map((q) => `${q.kind}|${q.resolvedAt}`));
  return (q) => q.status === "outdated" && moments.has(`${q.kind}|${q.resolvedAt}`);
}

function countsOf(own: readonly ConnectQuestion[], elsewhere: (q: ConnectQuestion) => boolean): ConnectState["counts"] {
  const result: ConnectState["counts"] = { 2: { answered: 0, total: 0 }, 3: { answered: 0, total: 0 }, 5: { answered: 0, total: 0 } };
  const open = new Map<string, { step: 2 | 3 | 5; open: boolean }>();
  for (const question of own) {
    const step = stepOfKind(question.kind);
    if (step === null || !(["open", "applied", "rejected"].includes(question.status) || elsewhere(question))) continue;
    const key = `${question.kind}|${question.person ?? question.subjectKey}`;
    open.set(key, { step, open: question.status === "open" || (open.get(key)?.open ?? false) });
  }
  for (const item of open.values()) {
    result[item.step].total += 1;
    if (!item.open) result[item.step].answered += 1;
  }
  return result;
}

/**
 * `questions`: of every connection (an answer elsewhere settles this one's too). `loads`: of this connection.
 * `going`: a load of this connection is at work now.
 */
export function connectState(
  sourceId: number, questions: readonly ConnectQuestion[], loads: readonly ConnectLoad[], going = false,
): ConnectState {
  const own = questions.filter((question) => question.sourceId === sourceId);
  const ordered = [...loads].sort((a, b) => a.startedAt - b.startedAt);
  const good = ordered.filter((load) => load.good);
  const last = ordered.at(-1);
  const waiting = waitingGames(questions, new Map(good.length === 0 ? [] : [[sourceId, good.at(-1)!.startedAt]]), new Set(questions.map((question) => question.sourceId)), sourceId);
  const counts = countsOf(own, answeredElsewhere(questions));
  const rejected = own.filter((question) => question.status === "rejected" && isBlocking(question.kind));
  const trouble = going || !last ? null
    : last.status === "error" ? "error" : last.status === "partial" ? "partial" : last.status === "running" ? "interrupted" : null;
  const left = (step: 2 | 3) => counts[step].total - counts[step].answered;
  const step: ConnectStep = good.length === 0 ? 1 : going ? 4 : left(2) > 0 ? 2 : left(3) > 0 ? 3 : waiting ? 4 : 5;
  return {
    step, counts, waiting, trouble,
    notCreated: new Set(rejected.flatMap((question) => gamesOf(question) ?? [])).size,
    noTeam: rejected.some((question) => question.kind === "our_team_unknown"),
  };
}

/**
 * Whether the connection is still being connected: it waits on something its first good load asked (or, when that load
 * could not tell our team, the first one after the team was named). A new opponent found by a later load is ordinary
 * work for the questions page, not an unfinished connection.
 */
export function isUnfinished(sourceId: number, questions: readonly ConnectQuestion[], loads: readonly ConnectLoad[]): boolean {
  const state = connectState(sourceId, questions, loads);
  if (state.step < 2 || state.step > 4) return false;
  const good = loads.filter((load) => load.good).sort((a, b) => a.startedAt - b.startedAt);
  const endOf = (load: ConnectLoad) => load.finishedAt ?? load.startedAt;
  const own = questions.filter((question) => question.sourceId === sourceId && isBlocking(question.kind));
  let until = endOf(good[0]);
  const team = own.find((question) => question.kind === "our_team_unknown" && question.createdAt <= until);
  if (team) {
    const next = team.resolvedAt === null ? undefined : good.find((load) => load.startedAt > team.resolvedAt!);
    until = next ? endOf(next) : Number.MAX_SAFE_INTEGER;
  }
  const lastGoodStart = good.at(-1)!.startedAt;
  return own.some((question) => question.createdAt <= until
    && (question.status === "open" || (question.resolvedAt !== null && question.status !== "rejected" && question.resolvedAt >= lastGoodStart)));
}

/**
 * What «Pabeigt» must ask about before leaving the people step: the people still unanswered, and the answers ticked or
 * filled on the page and not saved. Null: there is nothing to ask.
 */
export function finishWarning(left: number, unsaved: number): { left: string | null; unsaved: string | null } | null {
  if (left === 0 && unsaved === 0) return null;
  const one = left % 10 === 1 && left % 100 !== 11;
  return {
    left: left === 0 ? null
      : `${one ? "Neatbildēts" : "Neatbildēti"} ${left} ${one ? "cilvēks" : "cilvēki"}. Spēles tas neietekmē; atbildēt varēs sadaļā Ielāde → Pārbaude.`,
    unsaved: unsaved === 0 ? null : `Atzīmētās vai ierakstītās, bet nesaglabātās atbildes pazudīs: ${unsaved}.`,
  };
}
