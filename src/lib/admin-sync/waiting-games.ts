// Games that wait for nothing but a load: the question that held them back is answered and no load has read its
// connection since. Derived from the stored questions and runs, so it is the same after a reload. Pure.

/** The questions a new game waits for (sync/plan.ts records the waiting games with them). */
export const GAME_BLOCKING_KINDS = ["unknown_opponent", "looks_like_us", "id_conflict", "unknown_venue", "our_team_unknown"] as const;

export type BlockingQuestion = {
  sourceId: number; kind: string; subjectKey: string; status: string; resolvedAt: number | null; before: unknown;
};

export type WaitingGames = {
  /** The connections a load has to read. */
  sourceIds: number[];
  /** Games known to wait only for the load. */
  games: number;
  /** "Which team is ours" was answered: its games were never listed, so there are more than counted. */
  more: boolean;
  /** Game-blocking questions still unanswered: their games will not be made by this load. */
  openQuestions: number;
};

/** The games a question lists, as one text each; null when it never listed any ("which team is ours"). */
export function gamesOf(question: BlockingQuestion): string[] | null {
  const games = (question.before as { games?: unknown } | null)?.games;
  if (!Array.isArray(games)) return null;
  return (games as { date?: unknown; time?: unknown; home?: unknown; away?: unknown }[])
    .map((game) => [game.date, game.time ?? "", game.home, game.away].join("|"));
}

const listsGames = (question: BlockingQuestion) => question.kind === "our_team_unknown" || (gamesOf(question)?.length ?? 0) > 0;

/**
 * `loadedAt`: when each connection was last read by a load that ended well. `enabled`: the connections turned on.
 * Null when nothing waits for a load.
 */
export function waitingGames(
  questions: readonly BlockingQuestion[], loadedAt: ReadonlyMap<number, number>, enabled: ReadonlySet<number>,
  /** Count for this connection only; the answers of the others still close its questions. */
  onlySource?: number,
): WaitingGames | null {
  const own = questions.filter((question) => (GAME_BLOCKING_KINDS as readonly string[]).includes(question.kind) && enabled.has(question.sourceId));
  // An answer also settles the same question of the other connections, which close at the same moment as out of date.
  const answeredAt = new Set(own.filter((question) => question.status === "applied").map((question) => `${question.kind}|${question.resolvedAt}`));
  const mine = onlySource === undefined ? own : own.filter((question) => question.sourceId === onlySource);
  const unloaded = mine.filter((question) => question.resolvedAt !== null
    && (question.status === "applied" || (question.status === "outdated" && answeredAt.has(`${question.kind}|${question.resolvedAt}`)))
    && question.resolvedAt >= (loadedAt.get(question.sourceId) ?? 0));
  const held = new Set(mine.filter((question) => question.status === "open" || question.status === "rejected").flatMap((question) => gamesOf(question) ?? []));
  const ready = new Set<string>();
  const sourceIds = new Set<number>();
  let more = false;
  for (const question of unloaded) {
    if (question.kind === "our_team_unknown") {
      more = true;
      sourceIds.add(question.sourceId);
      continue;
    }
    for (const game of gamesOf(question) ?? []) {
      if (held.has(game)) continue;
      ready.add(game);
      sourceIds.add(question.sourceId);
    }
  }
  if (sourceIds.size === 0) return null;
  const open = mine.filter((question) => question.status === "open" && listsGames(question));
  return {
    sourceIds: [...sourceIds].sort((a, b) => a - b), games: ready.size, more,
    openQuestions: new Set(open.map((question) => `${question.kind}|${question.subjectKey}`)).size,
  };
}

export const WAITING_TITLE = "Atbildes saglabātas. Spēles vēl nav izveidotas.";

const isOne = (count: number) => count % 10 === 1 && count % 100 !== 11;

export function waitingLines({ games, more, openQuestions }: WaitingGames): string[] {
  const known = games > 0 ? `Ielādi gaida ${games} ${isOne(games) ? "spēle" : "spēles"}${more ? " un vēl spēles, kuru skaits iepriekš nav zināms" : ""}.`
    : "Gaidošo spēļu skaits būs zināms tikai pēc ielādes.";
  const held = openQuestions > 0
    ? [`Vēl neatbildēti jautājumi, kas aiztur spēles: ${openQuestions}. To spēles šī ielāde neizveidos.`] : [];
  return [known, ...held, "Nākamais solis ir ielāde; uz jautājumiem par cilvēkiem atbildiet pēc tās."];
}
