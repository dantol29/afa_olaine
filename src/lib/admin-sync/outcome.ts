import { MANUAL_SOURCE_HINT } from "@/lib/admin-sync/manual-source-hint";
import { type AnswerResult, type AnswersResult, ANSWER_TEXTS } from "@/lib/sync/proposals/answer";
import type { StartSyncRunResult } from "@/lib/sync/run/start";

// What a Server Action tells the screen after an answer or a start: a message in Latvian, whether it worked, and
// whether the proposals shown are out of date (the page is then reloaded and shows the new difference). Pure.

export type ActionOutcome = {
  ok: boolean;
  message: string;
  /** The question the message is about (a batch names the one that failed). */
  proposalId?: number;
  /** The proposals changed or were answered elsewhere: the screen reloads to show them as they are now. */
  stale?: boolean;
  /** Which proposals are out of date («novecojis»); a batch lists every one of them. */
  staleIds?: number[];
  /** The run that was started, and the connections it reads (the run's page shows the ones still waiting). */
  runId?: number;
  sourceIds?: number[];
};

const RIGA_TIME = new Intl.DateTimeFormat("lv-LV", { timeZone: "Europe/Riga", hour: "2-digit", minute: "2-digit", hour12: false });

const RIGA_DAY = new Intl.DateTimeFormat("lv-LV", { timeZone: "Europe/Riga", day: "2-digit", month: "2-digit" });

/** "HH:MM" in Riga, with the day ("DD.MM. HH:MM") when it is not the day of `now`. */
export function formatSince(timestamp: number, now: number): string {
  const day = RIGA_DAY.format(new Date(timestamp));
  return day === RIGA_DAY.format(new Date(now)) ? formatClock(timestamp) : `${day} ${formatClock(timestamp)}`;
}

/** "HH:MM" in Riga. */
export function formatClock(timestamp: number): string {
  return RIGA_TIME.format(new Date(timestamp));
}

export const OUTCOME_TEXTS = {
  answered: "Atbilde saglabāta.",
  rejected: "Noraidīts.",
  reopened: "Atvērts no jauna: tas atkal ir atvērto sarakstā.",
  reopenDisabled: "Pieslēgums ir izslēgts: atvērt no jauna nevar.",
  batch: (applied: number) => `Saglabātas atbildes: ${applied}.`,
  createdAll: (applied: number) => `Izveidoti jaunie: ${applied}. Lai spēles tiktu izveidotas, pie avota nospiediet «Pārbaudīt tagad» un «Saglabāt» vai palaidiet ielādi.`,
  nothingToCreate: "Nav neviena jauna pretinieka vai vietas, uz ko atbildēt.",
  started: "Ielāde sākta. Rezultāts būs redzams vēsturē.",
  saving: "Saglabāšana sākta.",
  busy: "Datubāze ir aizņemta ar citu darbu. Mēģiniet pēc brīža.",
  disabled: "Šis avots vairs nav atrodams: nav ko saglabāt.",
  stalePreview: "Avots vai dati ir mainījušies kopš pārbaudes. Nekas nav saglabāts: zemāk ir jaunais stāvoklis.",
  unreadSource: (error: string) => `Avots nav nolasīts: ${error}. Nekas nav saglabāts.`,
  running: (since: number, now: number) => `Ielāde jau notiek kopš ${formatSince(since, now)}.`,
  invalidSource: "Pieslēgums nav norādīts.",
  lineupTaken: (games: readonly string[]) =>
    `Neatbildēts palika jautājums par spēli ${games.join("; ")}: šis spēlētājs tās sastāvā jau ir. Izvēlieties citu spēlētāju vai noraidiet.`,
  withProposal: (proposalId: number, text: string) => `Jautājums ${proposalId}: ${text}`,
  restored: `Atgriezta: nākamā ielāde spēli izveidos no jauna; ${MANUAL_SOURCE_HINT}.`,
  alreadyRestored: "Šī spēle jau ir atgriezta.",
  invalidIgnoredGame: "Spēle nav norādīta.",
} as const;

/** The success text, with the games whose question stayed open. */
const withLeftOpen = (message: string, games: readonly string[]) => (games.length === 0 ? message : `${message} ${OUTCOME_TEXTS.lineupTaken(games)}`);

/** The result of one answer or rejection; `leftOpen` names the games of the questions the answer could not settle. */
export function answerOutcome(result: AnswerResult, rejecting = false, leftOpen: readonly string[] = []): ActionOutcome {
  if ("ok" in result) return { ok: true, message: withLeftOpen(rejecting ? OUTCOME_TEXTS.rejected : OUTCOME_TEXTS.answered, leftOpen) };
  if ("stale" in result) return { ok: false, stale: true, staleIds: result.stale.current ? [result.stale.current.id] : [], message: ANSWER_TEXTS.stale };
  if ("refused" in result) return { ok: false, message: ANSWER_TEXTS[result.refused] };
  return { ok: false, message: result.error };
}

/** The result of a batch: all or nothing; a failure names the question it came from. */
export function answersOutcome(result: AnswersResult, mode: "saved" | "created" | "rejected" = "saved", leftOpen: readonly string[] = []): ActionOutcome {
  if ("ok" in result) {
    const message = mode === "created" ? OUTCOME_TEXTS.createdAll(result.ok.applied) : mode === "rejected" ? OUTCOME_TEXTS.rejected : OUTCOME_TEXTS.batch(result.ok.applied);
    return { ok: true, message: withLeftOpen(message, leftOpen) };
  }
  if ("stale" in result) {
    const [first] = result.stale.current;
    return { ok: false, stale: true, staleIds: result.stale.current.map((view) => view.id), proposalId: first?.id, message: `${ANSWER_TEXTS.stale} Nekas nav saglabāts.` };
  }
  const text = "refused" in result ? ANSWER_TEXTS[result.refused] : result.error;
  return { ok: false, proposalId: result.proposalId, message: `${OUTCOME_TEXTS.withProposal(result.proposalId, text)} Nekas nav saglabāts.` };
}

/** The result of starting a run («Palaist ielādi tagad» or «Saglabāt» after a check). */
export function startOutcome(result: StartSyncRunResult, scope: "all" | "source", now: number = Date.now()): ActionOutcome {
  if ("runId" in result) return { ok: true, message: scope === "all" ? OUTCOME_TEXTS.started : OUTCOME_TEXTS.saving, runId: result.runId };
  if (result.refused === "running") return { ok: false, message: OUTCOME_TEXTS.running(result.since, now) };
  if (result.refused === "busy") return { ok: false, message: OUTCOME_TEXTS.busy };
  return { ok: false, message: OUTCOME_TEXTS.disabled };
}
