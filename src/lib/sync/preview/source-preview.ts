// What saving one connection's list would do, for the screen «Pārbaudīt tagad»: the games read, each with its state,
// the questions that would be asked, and a fingerprint of all of it. The same plan as a run makes (plan.ts), but from
// the list alone: protocol pages are read only when saving, so what they add is not shown. Nothing is written; pure.
import { fieldOf, KIND_TITLES, QUESTION_KINDS, SUGGESTION_KINDS, valueText } from "@/lib/admin-sync/cards";
import { versionOf } from "@/lib/preview/version";
import { seasonYearWarning } from "@/lib/rules/warnings";
import { GAME_FIELD_LABELS } from "@/lib/sync/field-labels";
import { observationsOf } from "@/lib/sync/group";
import { canonicalJson, ignoredNumberKey, sameCanonical } from "@/lib/sync/keys";
import { matchVenue } from "@/lib/sync/match/venues";
import { planRun } from "@/lib/sync/plan";
import { wouldCreate } from "@/lib/sync/proposals/would-create";
import { observationKey, wantedProtocols } from "@/lib/sync/run-scope";
import { currentValue } from "@/lib/sync/solve/game";
import type {
  Connection, ConnectionRead, GameDecision, GameField, GameGroup, GameRow, KnownGame, Observation, ProposalDraft, ProposalKind, SideMatch, SyncSnapshot,
} from "@/lib/sync/types";

export const PREVIEW_STATES = ["new", "differs", "linked", "waiting", "duplicate", "suggestion", "missing", "ignored", "same"] as const;
export type PreviewState = (typeof PREVIEW_STATES)[number];

export const PREVIEW_STATE_LABELS: Readonly<Record<PreviewState, string>> = {
  new: "Jauna", differs: "Atšķiras", linked: "Jau ir", waiting: "Gaida atbildi", duplicate: "Varbūt dublikāts", suggestion: "Tikai ieteikums",
  missing: "Nav avotā", ignored: "Dzēsta — netiks izveidota", same: "Jau ir datubāzē",
};

export type PreviewRow = {
  key: string; date: string; time: string | null; home: string; away: string; venue: string | null; score: string | null;
  state: PreviewState; notes: string[];
};

export type PreviewCounts = {
  newGames: number; changedGames: number; questions: number; suggestions: number; rosterAdded: number; rosterChanged: number;
  logos: number;
  /** Protocol pages the save will read. */
  protocols: number;
};

export type SourcePreview = {
  rows: PreviewRow[];
  /** New questions and suggestions the save would store, in plain words. */
  asks: string[];
  /** The kinds of the questions among them (no suggestions), for the count by kind. */
  questionKinds: ProposalKind[];
  counts: PreviewCounts;
  /** The list was not read whole: games may be missing from it. */
  partial: boolean;
  problems: string[];
  /** Games of another year than the season's: the same words the run writes into its row. Stops nothing. */
  warning: string | null;
  /** Rows of the source's list, ours or not. */
  listed: number;
  fingerprint: string;
};

type ReadOk = Extract<ConnectionRead, { state: "read" }>;

const GAME_FIELDS = Object.keys(GAME_FIELD_LABELS) as GameField[];
/** Writes that change a game already in the database; `linkSeen` only notes that the source still shows it. */
const CHANGING_WRITES: ReadonlySet<string> = new Set(["update", "linkAdd", "linkNumber", "replaceProtocol"]);

/** Writes that change what a game says. Tying it to one more source does not, so such a game is not «changed». */
const changesGame = (decision: GameDecision, row: GameRow, names: Names) => decision.writes.some((write) =>
  write.kind === "replaceProtocol" || (write.kind === "update" && updateNotes(row, write.fields, names).length > 0));

/** Where a game that is only being tied to this source came from: the entry of the source that has it, or by hand. */
function linkNote(known: KnownGame, sourceId: number, snapshot: SyncSnapshot, names: Names): string {
  if (known.links.length === 0) return "ievadīta ar roku; tiks piesaistīta šim avotam";
  const other = known.links.find((link) => link.sourceId !== sourceId);
  const connection = snapshot.connections.find((candidate) => candidate.sourceId === other?.sourceId);
  if (!connection) return "tiks piesaistīta šim avotam";
  return `izveidota no „${names.side(connection.entryId, null)}”; tiks piesaistīta arī šim avotam`;
}

const scoreText = (score: { home: number; away: number } | null) => (score === null ? null : `${score.home}:${score.away}`);

type Names = {
  venues: Record<number, string>;
  side(entryId: number | null, opponentId: number | null): string;
  game(row: GameRow): string;
};

function namesOf(snapshot: SyncSnapshot): Names {
  const entries = new Map(snapshot.entries.map((entry) => [entry.id, entry.name]));
  const opponents = new Map(snapshot.opponents.map((opponent) => [opponent.id, opponent.name]));
  const side = (entryId: number | null, opponentId: number | null) =>
    (entryId !== null ? entries.get(entryId) : opponents.get(opponentId!)) ?? "—";
  return {
    venues: Object.fromEntries(snapshot.venues.map((venue) => [venue.id, venue.name])),
    side,
    game: (row) => `${row.date} ${row.startTime}, ${side(row.homeEntryId, row.homeOpponentId)} – ${side(row.awayEntryId, row.awayOpponentId)}`,
  };
}

/** "laiks: 10:00 → 11:00" for every field the update changes. */
function updateNotes(row: GameRow, fields: Partial<GameRow>, names: Names): string[] {
  const next = { ...row, ...fields };
  return GAME_FIELDS.flatMap((field) => {
    const was = currentValue(row, field);
    const becomes = currentValue(next, field);
    if (sameCanonical(was, becomes)) return [];
    return [`${GAME_FIELD_LABELS[field]}: ${valueText(field, was, names.venues)} → ${valueText(field, becomes, names.venues)}`];
  });
}

/** What a field proposal says, "rezultāts: 2:1 → 3:1"; the kind's title where there is no field to compare. */
function draftText(draft: ProposalDraft, names: Names): string {
  const field = draft.newGameKey?.kind === "field" ? draft.newGameKey.field : fieldOf(draft.subjectKey);
  const label = field === null ? null : GAME_FIELD_LABELS[field as GameField] ?? null;
  const after = draft.kind === "sources_disagree" ? (draft.after as { value?: unknown } | null)?.value : draft.after;
  if (label !== null && (draft.kind === "manual_differs" || draft.kind === "late_change" || draft.kind === "sources_disagree")) {
    return `${KIND_TITLES[draft.kind]} — ${label}: ${valueText(field, draft.before, names.venues)} → ${valueText(field, after, names.venues)}`;
  }
  return KIND_TITLES[draft.kind];
}

/** One line of the list of new questions: the kind and what it is about. */
function askText(draft: ProposalDraft, snapshot: SyncSnapshot, names: Names): string {
  const after = (draft.after ?? {}) as { name?: unknown; content?: { name?: unknown }; observations?: { date?: string; home?: string; away?: string }[] };
  const known = draft.gameId === null ? null : snapshot.games.find((game) => game.id === draft.gameId) ?? null;
  const observation = after.observations?.[0];
  const playerId = (draft.before as { playerId?: number } | null)?.playerId;
  const player = playerId === undefined ? undefined : snapshot.players.find((candidate) => candidate.id === playerId);
  const subject = typeof after.name === "string" ? after.name
    : player ? player.name
    : typeof after.content?.name === "string" ? after.content.name
      : known ? names.game(known.row)
        : observation ? `${observation.date} ${observation.home} – ${observation.away}` : null;
  const text = draftText(draft, names);
  return subject === null ? text : `${text}: ${subject}`;
}

const SIDE_NOTES: Partial<Record<SideMatch["kind"], string>> = {
  unknown: "nezināms pretinieks", looksLikeUs: "izskatās pēc mūsu pieteikuma", conflict: "nosaukums un numurs nesakrīt",
};

/** Why a game of the list cannot be created yet. */
function waitingNotes(observation: Observation, decision: GameDecision, snapshot: SyncSnapshot, names: Names): string[] {
  const { game, sides } = observation;
  const notes = sides.flatMap((side, index) => {
    const note = SIDE_NOTES[side.kind];
    return note ? [`${note}: ${(index === 0 ? game.home : game.away).name}`] : [];
  });
  const venue = matchVenue(game.venueText, snapshot.venues);
  if (game.venueText === null) notes.push("avotā nav vietas");
  else if (venue.kind !== "venue") notes.push(`nezināma vieta: ${game.venueText}`);
  if (game.time === null) notes.push("avotā nav laika");
  return notes.length > 0 ? notes : decision.proposals.map((draft) => draftText(draft, names));
}

/** Fields of a shared game the source gives differently: they change only in a run that reads every source of it. */
function sharedNote(observation: Observation, row: GameRow, snapshot: SyncSnapshot): string[] {
  const { game } = observation;
  const venue = matchVenue(game.venueText, snapshot.venues);
  const differs = game.date !== row.date || (game.time !== null && game.time !== row.startTime)
    || (venue.kind === "venue" && venue.venueId !== row.venueId)
    || (game.score !== null && !sameCanonical(game.score, currentValue(row, "score")));
  return differs ? ["spēli rāda arī cits automātiskais avots: laiku, vietu un rezultātu maina tikai kopīgā ielāde"] : [];
}

function judge(
  group: GameGroup, decision: GameDecision, observation: Observation, sourceId: number, snapshot: SyncSnapshot, names: Names,
): { state: PreviewState; notes: string[] } {
  if (group.question === "sameGame") {
    const candidates = (group.candidateGameIds ?? []).flatMap((id) => snapshot.games.filter((game) => game.id === id));
    return { state: "duplicate", notes: candidates.map((game) => `varbūt tā ir: ${names.game(game.row)}`) };
  }
  if (group.question === "sameTime") return { state: "waiting", notes: ["divas spēles vienā laikā: divas vai viena?"] };
  const asked = decision.proposals.filter((draft) => SUGGESTION_KINDS.includes(draft.kind)).map((draft) => draftText(draft, names));
  if (group.gameId === null) {
    if (decision.writes.some((write) => write.kind === "create")) return { state: "new", notes: asked };
    return { state: "waiting", notes: waitingNotes(observation, decision, snapshot, names) };
  }
  const known = snapshot.games.find((game) => game.id === group.gameId)!;
  const shared = group.connections.some((id) => id !== sourceId) ? sharedNote(observation, known.row, snapshot) : [];
  const changes = decision.writes.flatMap((write) => {
    if (write.kind === "update") return updateNotes(known.row, write.fields, names);
    if (write.kind === "linkAdd") return [linkNote(known, sourceId, snapshot, names)];
    if (write.kind === "linkNumber") return ["tiks pierakstīts spēles numurs avotā"];
    return [];
  });
  if (decision.writes.some((write) => CHANGING_WRITES.has(write.kind))) {
    return { state: changesGame(decision, known.row, names) ? "differs" : "linked", notes: [...changes, ...asked, ...shared] };
  }
  if (decision.proposals.some((draft) => QUESTION_KINDS.includes(draft.kind))) {
    return { state: "waiting", notes: decision.proposals.map((draft) => draftText(draft, names)) };
  }
  return asked.length > 0 ? { state: "suggestion", notes: [...asked, ...shared] } : { state: "same", notes: shared };
}

/** `snapshot` is the one of a run by hand of this connection (run-scope.ts `forRun`). */
export function buildSourcePreview(conn: Connection, read: ReadOk, snapshot: SyncSnapshot, now: number): SourcePreview {
  const plan = planRun([read], snapshot, now);
  const names = namesOf(snapshot);
  const decisions = new Map(plan.games.map((decision) => [decision.groupKey, decision]));

  const observations = observationsOf(read, conn, snapshot);
  const rows: PreviewRow[] = observations.map((observation, index) => {
    const { game } = observation;
    const key = observationKey(game);
    const group = plan.groups.find((candidate) => candidate.observations.some((other) => observationKey(other.game) === key));
    const base = {
      key: `${index}|${key}`, date: game.date, time: game.time, home: game.home.name, away: game.away.name,
      venue: game.venueText, score: scoreText(game.score),
    };
    if (!group) {
      const ignored = game.externalId !== null && snapshot.ignoredNumbers.has(ignoredNumberKey(conn.type, game.externalId));
      return { ...base, state: ignored ? "ignored" : "same", notes: [] };
    }
    // The group's own observation of this row is already turned to the stored game's sides.
    const own = group.observations.find((other) => observationKey(other.game) === key)!;
    return { ...base, ...judge(group, decisions.get(group.key)!, own, conn.sourceId, snapshot, names) };
  });

  for (const decision of plan.games) {
    for (const draft of decision.proposals) {
      if (draft.kind !== "game_missing" || draft.sourceId !== conn.sourceId) continue;
      const { row } = snapshot.games.find((game) => game.id === draft.gameId)!;
      rows.push({
        key: `missing|${row.id}`, date: row.date, time: row.startTime, home: names.side(row.homeEntryId, row.homeOpponentId),
        away: names.side(row.awayEntryId, row.awayOpponentId), venue: names.venues[row.venueId] ?? null,
        score: scoreText(currentValue(row, "score") as { home: number; away: number } | null), state: "missing", notes: [],
      });
    }
  }
  rows.sort((a, b) => a.date.localeCompare(b.date) || (a.time ?? "").localeCompare(b.time ?? "") || a.key.localeCompare(b.key));

  const drafts = [...plan.games.flatMap((decision) => decision.proposals), ...plan.identity, ...plan.rosters.flatMap((roster) => roster.proposals)];
  const created = new Map<string, ProposalDraft>();
  for (const draft of drafts) {
    if (!wouldCreate(draft, snapshot.proposals)) continue;
    created.set(canonicalJson([draft.kind, draft.subjectKey, draft.newGameKey ?? null, draft.newGameKey ? draft.after : null]), draft);
  }
  const asks = [...created.values()];
  const rosterWrites = plan.rosters.flatMap((roster) => roster.writes);
  const counts: PreviewCounts = {
    newGames: plan.games.filter((decision) => decision.writes.some((write) => write.kind === "create")).length,
    changedGames: plan.games.filter((decision) => {
      const known = snapshot.games.find((game) => game.id === decision.gameId);
      return known !== undefined && changesGame(decision, known.row, names);
    }).length,
    questions: asks.filter((draft) => QUESTION_KINDS.includes(draft.kind)).length,
    suggestions: asks.filter((draft) => SUGGESTION_KINDS.includes(draft.kind)).length,
    rosterAdded: rosterWrites.filter((write) => write.kind === "rosterAdd").length,
    rosterChanged: rosterWrites.filter((write) => write.kind === "rosterUpdate").length,
    logos: plan.logos.length,
    protocols: wantedProtocols([read], snapshot, now).get(conn.sourceId)?.size ?? 0,
  };

  // Everything the save would do from the list, so a change of the source or of the database in between shows even
  // where the screen would look the same.
  const fingerprint = versionOf(canonicalJson({
    rows, counts, partial: read.list, problems: read.problems,
    games: plan.games.map((decision) => ({
      group: decision.groupKey, writes: decision.writes.filter((write) => write.kind !== "linkSeen"), proposals: decision.proposals,
    })),
    identity: plan.identity, logos: plan.logos,
    rosters: plan.rosters.map((roster) => ({ entryId: roster.entryId, writes: roster.writes, proposals: roster.proposals })),
  }));

  const readState = plan.states.get(conn.sourceId);
  return {
    rows, asks: asks.map((draft) => askText(draft, snapshot, names)), counts,
    questionKinds: asks.filter((draft) => QUESTION_KINDS.includes(draft.kind)).map((draft) => draft.kind),
    partial: readState?.state === "read" && readState.list === "partial", problems: read.problems, listed: read.games.length, fingerprint,
    warning: seasonYearWarning(observations.map(({ game }) => game.date), conn.seasonName),
  };
}
