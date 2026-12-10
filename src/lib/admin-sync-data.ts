import "server-only";

import { and, asc, count, desc, eq, gte, inArray, isNotNull, isNull, lte, max, ne } from "drizzle-orm";

import { db } from "@/db/client";
import {
  auditLog, championships, entries, entryRosters, gameEvents, games, gameSources, opponents, playerAliases, players, sources, staff, syncIgnoredGames, syncProposals, syncRuns, venues,
} from "@/db/schema";
import { loadGameLines } from "@/lib/admin-sports-data";
import { loadConnectionNames, type JournalRow } from "@/lib/admin-journal";
import { STATUS_LABELS } from "@/lib/club-labels";
import { aboutText,
  buildCards, groupProposals, type CardLookups, type CardSubject, noteOf, type Option, type PersonOption, type ProposalCard, QUESTION_KINDS, type SubjectLookups,
  subjectOf, SUGGESTION_KINDS,
} from "@/lib/admin-sync/cards";
import { countRequestsSince } from "@/lib/admin-sync-requests";
import { failedInARow, STREAK_LIMIT, statsSince, summarizeWeek, type WeekTotals } from "@/lib/admin-sync/stats";
import { sourceTypeLabel } from "@/lib/source-types";
import { type GoalsRow, compareGoals, type OurPlayerGoals, type SourcePlayerGoals } from "@/lib/admin-sync/goals-compare";
import { findCandidates } from "@/lib/preview/person-match";
import { readMatchablePlayers } from "@/lib/preview/player-snapshot";
import { PLAYER_GOAL_KINDS } from "@/lib/rules/player-stats";
import { createHttpFetcher } from "@/lib/sync/fetch";
import { parseLffTeamLink } from "@/lib/sync/parsers/lff/link";
import { parseLffRoster } from "@/lib/sync/parsers/lff/roster";
import { type ProposalView, readOpenProposals, viewOf } from "@/lib/sync/proposals/answer";
import { readableLink } from "@/lib/sync/registry";
import { sourceRowsOfRun, WRITE_RIGHT_MS, readRunningSince } from "@/lib/sync/run/runs";
import { loadSourcePreview } from "@/lib/sync/preview/load";
import { readConnections } from "@/lib/sync/snapshot";
import type { ProposalKind } from "@/lib/sync/types";
import type { Fetcher } from "@/lib/sync/fetch";

// What the Ielāde screens read (Pārbaude, Ieteikumi, Vēsture, the connections list). Read only; the answers and the
// starts go through the Server Actions.

export type AnswerOptions = {
  /** Opponents by sport. */
  opponents: Record<number, Option[]>;
  /** Entries by championship. */
  entries: Record<number, Option[]>;
  venues: Option[];
};

const RUN_CHANGES_LIMIT = 500;
export const CLOSED_LIMIT = 200;
const MAX_CANDIDATE_MARKS = 3;

const byName = (a: Option, b: Option) => a.name.localeCompare(b.name, "lv");

async function loadOptions(): Promise<AnswerOptions> {
  const [opponentRows, entryRows, venueRows] = await Promise.all([
    db.select({ id: opponents.id, name: opponents.name, sportId: opponents.sportId }).from(opponents),
    db.select({ id: entries.id, name: entries.name, championshipId: entries.championshipId }).from(entries),
    db.select({ id: venues.id, name: venues.name }).from(venues),
  ]);
  const group = <Row extends { id: number; name: string }>(rows: Row[], key: (row: Row) => number) => {
    const result: Record<number, Option[]> = {};
    for (const row of rows) (result[key(row)] ??= []).push({ id: row.id, name: row.name });
    for (const list of Object.values(result)) list.sort(byName);
    return result;
  };
  return {
    opponents: group(opponentRows, (row) => row.sportId), entries: group(entryRows, (row) => row.championshipId),
    venues: venueRows.map((row) => ({ id: row.id, name: row.name })).sort(byName),
  };
}

function personMarks(candidate: ReturnType<typeof findCandidates>[number]): string[] {
  return [
    candidate.byVariant ? "pēc vārda varianta" : null,
    candidate.approximateDate ? "datums aptuvens" : null,
    candidate.status === "active" ? null : STATUS_LABELS[candidate.status],
    candidate.adminNote && !candidate.approximateDate ? candidate.adminNote : null,
  ].filter((mark): mark is string => mark !== null).slice(0, MAX_CANDIDATE_MARKS);
}

const asRecord = (value: unknown): Record<string, unknown> => (typeof value === "object" && value !== null ? value as Record<string, unknown> : {});

/** Candidates of every "who is it?" question as the database holds the players now. */
async function currentCandidates(views: readonly ProposalView[]): Promise<Record<number, PersonOption[]>> {
  const questions = views.filter((view) => view.kind === "unknown_person" && asRecord(asRecord(view.after).content).rowKind !== "staff"
    && asRecord(asRecord(view.after).deferred).rowKind !== "staff");
  if (questions.length === 0) return {};
  const everyone = await readMatchablePlayers(db);
  const result: Record<number, PersonOption[]> = {};
  for (const view of questions) {
    const content = asRecord(asRecord(view.after).content);
    const name = typeof content.name === "string" ? content.name : "";
    const birthdate = typeof content.birthDate === "string" ? content.birthDate : null;
    result[view.id] = findCandidates({ name, birthdate }, everyone, new Set())
      .map((candidate) => ({ id: candidate.id, name: candidate.name, birthdate: candidate.birthdate, marks: personMarks(candidate) }));
  }
  return result;
}

/** Our players of each side of the games the "which side?" questions are about (only sides that are ours). */
async function currentSidePlayers(views: readonly ProposalView[]): Promise<CardLookups["sidePlayers"]> {
  const gameIds = [...new Set(views.filter((view) => view.kind === "side_unknown" && view.gameId !== null).map((view) => view.gameId as number))];
  if (gameIds.length === 0) return {};
  const rows = await db.select({ id: games.id, home: games.homeEntryId, away: games.awayEntryId }).from(games).where(inArray(games.id, gameIds));
  const entryIds = rows.flatMap((row) => [row.home, row.away]).filter((id): id is number => id !== null);
  const roster = entryIds.length === 0 ? [] : await db.select({ entryId: entryRosters.entryId, id: players.id, name: players.name })
    .from(entryRosters).innerJoin(players, eq(players.id, entryRosters.playerId)).where(inArray(entryRosters.entryId, entryIds));
  const side = (entryId: number | null): Option[] | null => (entryId === null ? null
    : roster.filter((row) => row.entryId === entryId).map((row) => ({ id: row.id, name: row.name })).sort(byName));
  return Object.fromEntries(rows.map((row) => [row.id, { home: side(row.home), away: side(row.away) }]));
}

/** Game ids a card shows by name: its own game and the candidates of "is it this game?". */
function gameIdsOf(views: readonly ProposalView[]): number[] {
  const ids = new Set<number>();
  for (const view of views) {
    if (view.gameId !== null) ids.add(view.gameId);
    for (const candidate of Array.isArray(asRecord(view.before).candidates) ? asRecord(view.before).candidates as unknown[] : []) {
      const gameId = asRecord(candidate).gameId;
      if (typeof gameId === "number") ids.add(gameId);
    }
  }
  return [...ids];
}

/** Of the people the questions were asked with, those still in the database (merged-away or deleted ones are not). */
async function existingPeopleOf(views: readonly ProposalView[]): Promise<NonNullable<CardLookups["existingPeople"]>> {
  const ids = [...new Set(views.flatMap((view) => (Array.isArray(asRecord(view.after).candidates) ? asRecord(view.after).candidates as unknown[] : [])
    .map((candidate) => asRecord(candidate).id).filter((id): id is number => typeof id === "number")))];
  if (ids.length === 0) return { players: [], staff: [] };
  const [playerRows, staffRows] = await Promise.all([
    db.select({ id: players.id }).from(players).where(inArray(players.id, ids)),
    db.select({ id: staff.id }).from(staff).where(inArray(staff.id, ids)),
  ]);
  return { players: playerRows.map((row) => row.id), staff: staffRows.map((row) => row.id) };
}

/** The player names behind the ids a question carries (a missing roster row, a changed number or position). */
async function subjectLookupsOf(views: readonly ProposalView[]): Promise<SubjectLookups> {
  const playerIds = views.flatMap((view) => {
    const playerId = view.kind === "roster_missing" ? (view.before as { playerId?: unknown } | null)?.playerId : undefined;
    return typeof playerId === "number" ? [playerId] : [];
  });
  const rowIds = views.flatMap((view) => {
    const rowId = /^entryroster:(\d+)\|/.exec(view.subjectKey)?.[1];
    return rowId === undefined ? [] : [Number(rowId)];
  });
  const [named, rows] = await Promise.all([
    playerIds.length === 0 ? [] : db.select({ id: players.id, name: players.name }).from(players).where(inArray(players.id, playerIds)),
    rowIds.length === 0 ? [] : db.select({ id: entryRosters.id, name: players.name }).from(entryRosters)
      .innerJoin(players, eq(players.id, entryRosters.playerId)).where(inArray(entryRosters.id, rowIds)),
  ]);
  return {
    playerNames: Object.fromEntries(named.map((row) => [row.id, row.name])),
    rosterRowNames: Object.fromEntries(rows.map((row) => [row.id, row.name])),
  };
}

async function loadLookups(views: readonly ProposalView[]): Promise<CardLookups> {
  const gameIds = gameIdsOf(views);
  const [names, connections, lines, venueRows, personCandidates, sidePlayers, existingPeople] = await Promise.all([
    loadConnectionNames(), readConnections(db),
    gameIds.length === 0 ? [] : loadGameLines(inArray(games.id, gameIds)),
    db.select({ id: venues.id, name: venues.name }).from(venues),
    currentCandidates(views), currentSidePlayers(views), existingPeopleOf(views),
  ]);
  const subjects = await subjectLookupsOf(views);
  return {
    connectionNames: Object.fromEntries(names),
    connectionInfo: Object.fromEntries(connections.map((conn) => [conn.sourceId, { sportId: conn.sportId, championshipId: conn.championshipId, enabled: conn.enabled }])),
    gameLabels: Object.fromEntries(lines.map((line) => [line.id, `${line.date} ${line.startTime}, ${line.home} – ${line.away}`])),
    venueNames: Object.fromEntries(venueRows.map((row) => [row.id, row.name])),
    personCandidates, sidePlayers, existingPeople, ...subjects,
  };
}

export type ProposalBoard = { cards: ProposalCard[]; options: AnswerOptions };

async function loadBoard(kinds: readonly ProposalKind[], sourceIds?: readonly number[]): Promise<ProposalBoard> {
  const views = (await readOpenProposals(db, sourceIds)).filter((view) => kinds.includes(view.kind));
  const [lookups, options] = await Promise.all([loadLookups(views), loadOptions()]);
  return { cards: buildCards(views, kinds, lookups), options };
}

/** «Pārbaude»: the open questions (of some connections, or all). */
export function loadQuestionBoard(sourceIds?: readonly number[]): Promise<ProposalBoard> {
  return loadBoard(QUESTION_KINDS, sourceIds);
}

/** «Ieteikumi»: the open suggestions. */
export function loadSuggestionBoard(): Promise<ProposalBoard> {
  return loadBoard(SUGGESTION_KINDS);
}

export type ClosedProposal = {
  id: number; kind: ProposalKind; message: string | null; subject: CardSubject | null; status: string; version: string; connection: string; gameId: number | null; resolvedAt: number | null; lastSeenAt: number;
};

/** The latest answered, rejected and outdated proposals (newest first). */
export async function loadClosedProposals(): Promise<ClosedProposal[]> {
  const [rows, names] = await Promise.all([
    db.select().from(syncProposals).where(ne(syncProposals.status, "open")).orderBy(desc(syncProposals.resolvedAt), desc(syncProposals.id)).limit(CLOSED_LIMIT),
    loadConnectionNames(),
  ]);
  const views = rows.map(viewOf);
  const subjects = await subjectLookupsOf(views);
  return rows.map((row, index) => {
    const view = views[index];
    return {
      id: row.id, kind: view.kind, message: noteOf(view.kind, row.message), version: view.version,
      subject: subjectOf(view, subjects) ?? (aboutText(view) === null ? null : { name: aboutText(view), facts: [] }), status: row.status, connection: names.get(row.sourceId) ?? `avots ${row.sourceId}`,
      gameId: row.gameId, resolvedAt: row.resolvedAt, lastSeenAt: row.lastSeenAt,
    };
  });
}

/** Open questions and suggestions as cards, the way the screens list them (one question of two connections is one). */
export async function countOpenProposals(): Promise<{ questions: number; suggestions: number }> {
  const [views, connections] = await Promise.all([
    readOpenProposals(db),
    db.select({ id: sources.id, enabled: sources.isEnabled }).from(sources),
  ]);
  const info = Object.fromEntries(connections.map((row) => [row.id, { enabled: row.enabled }]));
  return {
    questions: groupProposals(views, QUESTION_KINDS, info).size,
    suggestions: groupProposals(views, SUGGESTION_KINDS, info).size,
  };
}

/** The numbers of the four Ielāde tabs: open cards, all runs, and the requests of the last 7 days. */
export async function countIeladeTabs(now: number = Date.now()) {
  const [open, runs, requests] = await Promise.all([
    countOpenProposals(),
    db.$count(syncRuns, isNull(syncRuns.sourceId)),
    countRequestsSince(statsSince(now)),
  ]);
  return { ...open, runs, requests };
}

/** The numbers of the lists of Ieteikumi that are not the open one. */
export async function countClosedLists() {
  const [closed, deletedGames] = await Promise.all([
    db.$count(syncProposals, ne(syncProposals.status, "open")),
    db.$count(syncIgnoredGames),
  ]);
  return { closed, deletedGames };
}

// ---------------------------------------------------------------------------
// Connections and runs
// ---------------------------------------------------------------------------

export type ConnectionRow = {
  id: number; type: string; isScheduled: boolean; entryId: number; entryName: string; championshipName: string;
  lastRun: typeof syncRuns.$inferSelect | null; openQuestions: number;
};

/** Every connection with its entry, its last run and how many questions wait for it. */
export async function loadConnectionRows(): Promise<ConnectionRow[]> {
  const rows = await db.select({
    id: sources.id, type: sources.type, isScheduled: sources.isScheduled, entryId: entries.id, entryName: entries.name, championshipName: championships.name,
  }).from(sources).innerJoin(entries, eq(entries.id, sources.entryId)).innerJoin(championships, eq(championships.id, entries.championshipId))
    .orderBy(asc(sources.id));
  if (rows.length === 0) return [];
  const [open, runs] = await Promise.all([
    readOpenProposals(db),
    db.select().from(syncRuns).where(inArray(syncRuns.id, db.select({ id: max(syncRuns.id) }).from(syncRuns)
      .where(inArray(syncRuns.sourceId, rows.map((row) => row.id))).groupBy(syncRuns.sourceId))),
  ]);
  return rows.map((row) => ({
    ...row,
    lastRun: runs.find((run) => run.sourceId === row.id) ?? null,
    openQuestions: open.filter((view) => view.sourceId === row.id && QUESTION_KINDS.includes(view.kind)).length,
  }));
}

/** The connections «Palaist ielādi tagad» would read now, in the order it reads them. */
export async function loadScheduledSources(): Promise<{ id: number; label: string }[]> {
  const rows = await db.select({ id: sources.id, type: sources.type, entryName: entries.name, championshipName: championships.name })
    .from(sources).innerJoin(entries, eq(entries.id, sources.entryId)).innerJoin(championships, eq(championships.id, entries.championshipId))
    .where(and(eq(sources.isEnabled, true), eq(sources.isScheduled, true))).orderBy(asc(sources.id));
  return rows.map((row) => ({ id: row.id, label: `${sourceTypeLabel(row.type)} · ${row.entryName} · ${row.championshipName}` }));
}

/** The check of one connection for its screen: the connection's name, whether a run is going, and what a save would do. */
export async function loadSourceCheck(sourceId: number, fetcher: Fetcher = createHttpFetcher()) {
  return loadSourcePreview({ db, fetcher, now: Date.now }, sourceId);
}

/** Since when a run is going, or null. */
export async function loadRunningSince(now: number = Date.now()): Promise<number | null> {
  return readRunningSince(db, now);
}

export const RECENT_RUN_COUNT = 30;

export type RunDetail = {
  run: typeof syncRuns.$inferSelect;
  sourceRows: (typeof syncRuns.$inferSelect)[];
  changes: JournalRow[];
  hasMoreChanges: boolean;
  /** The run is still at work (a "running" row older than the right to write is a cut-off one). */
  going: boolean;
  /** Connections of the run's rows (their number is the key of its questions). */
  sourceIds: number[];
};

/** A whole-run row, or the latest one when `runId` is null; undefined when there is none. */
export async function loadRunDetail(runId: number | null, now: number = Date.now()): Promise<RunDetail | undefined> {
  const [run] = runId === null
    ? await db.select().from(syncRuns).where(isNull(syncRuns.sourceId)).orderBy(desc(syncRuns.id)).limit(1)
    : await db.select().from(syncRuns).where(and(isNull(syncRuns.sourceId), eq(syncRuns.id, runId))).limit(1);
  if (!run) return undefined;
  const sourceRows = await sourceRowsOfRun(db, run.id);
  const sourceIds = sourceRows.flatMap((row) => (row.sourceId === null ? [] : [row.sourceId]));
  const names = await loadConnectionNames();
  const going = run.status === "running" && run.startedAt > now - WRITE_RIGHT_MS;
  if (sourceIds.length === 0) return { run, sourceRows, changes: [], hasMoreChanges: false, going, sourceIds };
  // The run's own writes: the background (the sync) of its connections between its start and its end. Answers the
  // admin gives are journalled as the connection's sync too, but outside this window.
  const found = await db.select().from(auditLog).where(and(
    eq(auditLog.actor, "sync"), inArray(auditLog.actorSourceId, sourceIds), gte(auditLog.createdAt, run.startedAt), lte(auditLog.createdAt, run.finishedAt ?? now),
  )).orderBy(asc(auditLog.id)).limit(RUN_CHANGES_LIMIT + 1);
  const changes = found.slice(0, RUN_CHANGES_LIMIT).map((row): JournalRow => ({
    id: row.id, createdAt: row.createdAt, actor: row.actor, table: row.tableName, recordKey: row.recordKey, action: row.action,
    before: row.beforeJson ? JSON.parse(row.beforeJson) as Record<string, unknown> : null,
    after: row.afterJson ? JSON.parse(row.afterJson) as Record<string, unknown> : null,
    connection: row.actorSourceId === null ? null : names.get(row.actorSourceId) ?? `avots ${row.actorSourceId}`,
  }));
  return { run, sourceRows, changes, hasMoreChanges: found.length > RUN_CHANGES_LIMIT, going, sourceIds };
}

export const CHANGES_LIMIT = RUN_CHANGES_LIMIT;

// ---------------------------------------------------------------------------
// «Salīdzināt vārtus ar LFF»
// ---------------------------------------------------------------------------

export type GoalsComparison = { rows: GoalsRow[] } | { error: string };

const NOT_COMPARABLE = "Salīdzināšana pieejama tikai LFF pieslēgumam ar komandas lapas saiti.";

/**
 * Reads the team page now (nothing is stored, no lock) and sets the goals of each player there against the goals of
 * our protocols of this entry's games. Only for an LFF connection.
 */
export async function loadGoalsComparison(sourceId: number, fetcher: Fetcher = createHttpFetcher()): Promise<GoalsComparison> {
  const [conn] = await readConnections(db, [sourceId]);
  if (!conn || conn.type !== "lff") return { error: NOT_COMPARABLE };
  const link = readableLink(conn);
  const expect = link === null ? null : parseLffTeamLink(link);
  if (link === null || expect === null) return { error: NOT_COMPARABLE };
  // Not part of a run, so not in the request log (its rows belong to a run).
  const page = await fetcher({ url: link, expect: "html", purpose: "roster" });
  if (!page.ok) return { error: `Lapa nav nolasīta: ${page.error}` };
  const parsed = parseLffRoster(page.body, expect);
  if (parsed.kind !== "ok" && parsed.kind !== "partial") return { error: "Sastāva lapa nav nolasīta." };
  const source: SourcePlayerGoals[] = parsed.data.players.map((player) => ({ personId: player.personId, name: player.name, goals: player.stats.goals }));
  return { rows: compareGoals(source, await ownGoalsOf(conn.entryId, conn.sourceId)) };
}

/**
 * The goals of the entry's players in the protocols of the games this connection links (`game_sources`; a game
 * added by hand has no protocol from this source and is not counted), on the entry's own side of each game, with
 * the numbers the source knows the players by.
 */
async function ownGoalsOf(entryId: number, sourceId: number): Promise<OurPlayerGoals[]> {
  const sideOf = new Map<number, "home" | "away">();
  const linked = db.select({ id: gameSources.gameId }).from(gameSources).where(eq(gameSources.sourceId, sourceId));
  for (const row of await db.select({ id: games.id }).from(games).where(and(eq(games.homeEntryId, entryId), inArray(games.id, linked)))) sideOf.set(row.id, "home");
  for (const row of await db.select({ id: games.id }).from(games).where(and(eq(games.awayEntryId, entryId), inArray(games.id, linked)))) sideOf.set(row.id, "away");
  if (sideOf.size === 0) return [];
  const events = await db.select({ gameId: gameEvents.gameId, side: gameEvents.side, playerId: gameEvents.playerId, kind: gameEvents.kind })
    .from(gameEvents).where(inArray(gameEvents.gameId, [...sideOf.keys()]));
  const goals = new Map<number, number>();
  for (const event of events) {
    if (event.playerId === null || event.side !== sideOf.get(event.gameId) || !PLAYER_GOAL_KINDS.has(event.kind)) continue;
    goals.set(event.playerId, (goals.get(event.playerId) ?? 0) + 1);
  }
  const ids = [...goals.keys()];
  if (ids.length === 0) return [];
  const [people, numbers] = await Promise.all([
    db.select({ id: players.id, name: players.name }).from(players).where(inArray(players.id, ids)),
    db.select({ ownerId: playerAliases.ownerId, value: playerAliases.value }).from(playerAliases)
      .where(and(eq(playerAliases.kind, "external_id"), eq(playerAliases.sourceType, "lff"), inArray(playerAliases.ownerId, ids))),
  ]);
  return people.map((person) => ({
    playerId: person.id, name: person.name, goals: goals.get(person.id) ?? 0,
    sourceIds: numbers.filter((row) => row.ownerId === person.id).map((row) => row.value),
  }));
}

// ---------------------------------------------------------------------------
// Statistics of the loads (Sākums, Pārbaude)
// ---------------------------------------------------------------------------

export type ConnectionStat = {
  id: number; entryId: number; label: string; lastSuccessAt: number | null; failedInARow: number; openQuestions: number;
};

export type SyncStats = {
  connections: ConnectionStat[];
  /** `requests`: requests to the sources (LFF, Viola) of the period, from the request log. */
  week: WeekTotals & { questionsCreated: number; questionsClosed: number; requests: number };
};

/**
 * State of each automatic connection and the totals of the last 7 days. Read only and cheap: the latest rows of a
 * connection (newest first, capped), whole-run rows, proposals and the request count of the period only.
 */
export async function loadSyncStats(now: number = Date.now()): Promise<SyncStats> {
  const since = statsSince(now);
  const [rows, open] = await Promise.all([
    db.select({ id: sources.id, type: sources.type, entryId: entries.id, entryName: entries.name }).from(sources).innerJoin(entries, eq(entries.id, sources.entryId))
      .where(and(eq(sources.isEnabled, true), eq(sources.isScheduled, true))).orderBy(asc(sources.id)),
    readOpenProposals(db),
  ]);
  const connections = await Promise.all(rows.map(async (row): Promise<ConnectionStat> => {
    const recent = await db.select({ status: syncRuns.status, startedAt: syncRuns.startedAt }).from(syncRuns)
      .where(eq(syncRuns.sourceId, row.id)).orderBy(desc(syncRuns.id)).limit(STREAK_LIMIT);
    // A success older than the cap is found by a second look that stops at the first hit.
    const success = recent.find((run) => run.status === "success") ?? (recent.length < STREAK_LIMIT ? undefined
      : (await db.select({ startedAt: syncRuns.startedAt }).from(syncRuns)
        .where(and(eq(syncRuns.sourceId, row.id), eq(syncRuns.status, "success"))).orderBy(desc(syncRuns.id)).limit(1))[0]);
    return {
      id: row.id, entryId: row.entryId, label: `${sourceTypeLabel(row.type)} · ${row.entryName}`, lastSuccessAt: success?.startedAt ?? null,
      failedInARow: failedInARow(recent),
      openQuestions: open.filter((view) => view.sourceId === row.id && QUESTION_KINDS.includes(view.kind)).length,
    };
  }));
  const [wholeRuns, [created], [closed], requests] = await Promise.all([
    db.select({
      status: syncRuns.status, startedAt: syncRuns.startedAt, finishedAt: syncRuns.finishedAt, addedCount: syncRuns.addedCount, autoChangedCount: syncRuns.autoChangedCount,
    }).from(syncRuns).where(and(isNull(syncRuns.sourceId), gte(syncRuns.startedAt, since))),
    db.select({ count: count() }).from(syncProposals).where(gte(syncProposals.createdAt, since)),
    db.select({ count: count() }).from(syncProposals).where(and(isNotNull(syncProposals.resolvedAt), gte(syncProposals.resolvedAt, since))),
    countRequestsSince(since),
  ]);
  return { connections, week: { ...summarizeWeek(wholeRuns), questionsCreated: created.count, questionsClosed: closed.count, requests } };
}
