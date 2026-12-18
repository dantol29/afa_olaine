import "server-only";

import { and, asc, count, desc, eq, gte, inArray, isNotNull, isNull, lte, max, ne, notLike, or, sql } from "drizzle-orm";

import { db } from "@/db/client";
import {
  auditLog, championships, entries, entryRosters, entryTeams, gameEvents, games, gameSources, opponents, playerAliases, players, sources, staff, staffAliases, staffPositions,
  seasons, staffRoles, syncIgnoredGames, syncProposals, syncRuns, teams, venues,
} from "@/db/schema";
import { loadGameLines } from "@/lib/admin-sports-data";
import { formatFullDate } from "@/lib/date-display";
import { loadConnectionNames, type JournalRow } from "@/lib/admin-journal";
import { loadRunChanges } from "@/lib/admin-run-changes";
import { NO_CHANGES, type RunChanges } from "@/lib/admin-sync/run-format";
import { STATUS_LABELS } from "@/lib/club-labels";
import { aboutText,
  buildCards, countQuestionsOf, groupProposals, type CardLookups, type CardSubject, noteOf, type Option, type PersonOption, type ProposalCard, QUESTION_KINDS, type StaffNamesake,
  type SubjectLookups, subjectOf, SUGGESTION_KINDS,
} from "@/lib/admin-sync/cards";
import { protocolPeople } from "@/lib/admin-sync/protocol-diff";
import { type ConnectQuestion, type ConnectState, connectState, isUnfinished, stepOfKind } from "@/lib/admin-sync/connect-steps";
import { countRequestsSince } from "@/lib/admin-sync-requests";
import type { HomeSource } from "@/lib/admin-sync/home-summary";
import { failedInARow, STREAK_LIMIT, statsSince, summarizeWeek, type WeekTotals } from "@/lib/admin-sync/stats";
import { sourceTypeLabel, TEAM_LINK_NAME } from "@/lib/source-types";
import { type GoalsRow, compareGoals, type OurPlayerGoals, type SourcePlayerGoals } from "@/lib/admin-sync/goals-compare";
import { nameKey } from "@/lib/player-import";
import { findCandidates } from "@/lib/preview/person-match";
import { readMatchablePlayers } from "@/lib/preview/player-snapshot";
import { PLAYER_GOAL_KINDS } from "@/lib/rules/player-stats";
import { createHttpFetcher } from "@/lib/sync/fetch";
import { parseLffTeamLink } from "@/lib/sync/parsers/lff/link";
import { parseLffRoster } from "@/lib/sync/parsers/lff/roster";
import { type ProposalView, readOpenProposals, turnedDownQuestions, viewOf } from "@/lib/sync/proposals/answer";
import { readableLink } from "@/lib/sync/registry";
import { sourceRowsOfRun, WRITE_RIGHT_MS, readRunningSince } from "@/lib/sync/run/runs";
import { loadSourcePreview } from "@/lib/sync/preview/load";
import { readConnections } from "@/lib/sync/snapshot";
import type { ProposalKind } from "@/lib/sync/types";
import { GAME_BLOCKING_KINDS, type WaitingGames, waitingGames } from "@/lib/admin-sync/waiting-games";
import { STALE_PREVIEW_TEXT } from "@/lib/sync/pipeline";
import { type LiveProgress, readProgress } from "@/lib/sync/run/live-progress";
import type { Executor } from "@/lib/write/table-keys";
import type { Fetcher } from "@/lib/sync/fetch";

// What the Ielāde screens read (Pārbaude, Ieteikumi, Vēsture, the connections list). Read only; the answers and the
// starts go through the Server Actions.

export type AnswerOptions = {
  /** Opponents by sport. */
  opponents: Record<number, Option[]>;
  /** Entries by championship. */
  entries: Record<number, Option[]>;
  venues: Option[];
  /** Every player, for «cits spēlētājs…» of a "who is it?" question. */
  players: (Option & { birthdate: string | null })[];
};

const RUN_CHANGES_LIMIT = 500;
/** How many closed proposals one screen adds: the first page, and each «Rādīt vēl». */
export const CLOSED_LIMIT = 200;
/** The closed states a list can be narrowed to, by the word in the address. */
export const CLOSED_STATES = { piemerots: "applied", noraidits: "rejected", novecojis: "outdated" } as const;
export type ClosedStateKey = keyof typeof CLOSED_STATES;
const MAX_CANDIDATE_MARKS = 3;

const byName = (a: Option, b: Option) => a.name.localeCompare(b.name, "lv");

async function loadOptions(): Promise<AnswerOptions> {
  const [opponentRows, entryRows, venueRows, playerRows] = await Promise.all([
    db.select({ id: opponents.id, name: opponents.name, sportId: opponents.sportId }).from(opponents),
    db.select({ id: entries.id, name: entries.name, championshipId: entries.championshipId }).from(entries),
    db.select({ id: venues.id, name: venues.name }).from(venues),
    db.select({ id: players.id, name: players.name, birthdate: players.birthdate }).from(players),
  ]);
  const group = <Row extends { id: number; name: string }>(rows: Row[], key: (row: Row) => number) => {
    const result: Record<number, Option[]> = {};
    for (const row of rows) (result[key(row)] ??= []).push({ id: row.id, name: row.name });
    for (const list of Object.values(result)) list.sort(byName);
    return result;
  };
  return {
    opponents: group(opponentRows, (row) => row.sportId), entries: group(entryRows, (row) => row.championshipId),
    venues: venueRows.map((row) => ({ id: row.id, name: row.name })).sort(byName), players: playerRows.sort(byName),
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

/**
 * For every "who is it?" question, the members of «Vadība» with that name (or name variant), with their roles. Asked
 * about players too: a coach is often listed among a team's players as well.
 */
async function currentStaffNamesakes(views: readonly ProposalView[]): Promise<NonNullable<CardLookups["staffNamesakes"]>> {
  const questions = views.filter((view) => view.kind === "unknown_person");
  if (questions.length === 0) return {};
  const [people, variants, positions] = await Promise.all([
    db.select({ id: staff.id, name: staff.name, birthdate: staff.birthdate }).from(staff).orderBy(asc(staff.id)),
    db.select({ staffId: staffAliases.ownerId, value: staffAliases.value }).from(staffAliases).where(eq(staffAliases.kind, "name")),
    db.select({ staffId: staffPositions.staffId, role: staffRoles.name, team: teams.name }).from(staffPositions)
      .innerJoin(staffRoles, eq(staffRoles.id, staffPositions.roleId)).leftJoin(teams, eq(teams.id, staffPositions.teamId))
      .orderBy(asc(staffPositions.id)),
  ]);
  const byName = new Map<string, Set<number>>();
  const index = (name: string, id: number) => byName.set(nameKey(name), (byName.get(nameKey(name)) ?? new Set()).add(id));
  for (const person of people) index(person.name, person.id);
  for (const variant of variants) index(variant.value, variant.staffId);
  const rolesOf = (staffId: number) => positions.filter((row) => row.staffId === staffId).map((row) => (row.team ? `${row.role} (${row.team})` : row.role));
  const result: Record<number, StaffNamesake[]> = {};
  for (const view of questions) {
    const after = asRecord(view.after);
    const name = asRecord(after.content).name || asRecord(asRecord(after.deferred).row).name;
    const key = typeof name === "string" ? nameKey(name) : "";
    const ids = key === "" ? undefined : byName.get(key);
    if (ids) result[view.id] = people.filter((person) => ids.has(person.id)).map((person) => ({ ...person, roles: rolesOf(person.id) }));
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

/** The people named by the rows of a protocol replacement: the stored ones and the ones offered. */
function protocolRowPeople(views: readonly ProposalView[]): { players: number[]; staff: number[] } {
  const people = views.filter((view) => view.kind === "protocol_changed" || (view.kind === "sources_disagree" && view.subjectKey.endsWith("|protocol")))
    .flatMap((view) => [view.before, view.kind === "protocol_changed" ? view.after : asRecord(view.after).value])
    .map(protocolPeople);
  return { players: people.flatMap((side) => side.players), staff: [...new Set(people.flatMap((side) => side.staff))] };
}

/** When each open proposal was last confirmed by a run, by proposal id. */
async function lastSeenOf(views: readonly ProposalView[]): Promise<NonNullable<CardLookups["lastSeenAt"]>> {
  if (views.length === 0) return {};
  const rows = await db.select({ id: syncProposals.id, lastSeenAt: syncProposals.lastSeenAt }).from(syncProposals).where(eq(syncProposals.status, "open"));
  return Object.fromEntries(rows.map((row) => [row.id, row.lastSeenAt]));
}

/** "U15 · U-15 Meistarības B grupa · 2025" of each connection: the team (or the entry's name), the championship and the season. */
async function loadConnectionContexts(): Promise<Record<number, string>> {
  const [rows, teamRows] = await Promise.all([
    db.select({ sourceId: sources.id, entryId: entries.id, entry: entries.name, championship: championships.name, season: seasons.name }).from(sources)
      .innerJoin(entries, eq(entries.id, sources.entryId)).innerJoin(championships, eq(championships.id, entries.championshipId))
      .innerJoin(seasons, eq(seasons.id, championships.seasonId)),
    db.select({ entryId: entryTeams.entryId, name: teams.name }).from(entryTeams).innerJoin(teams, eq(teams.id, entryTeams.teamId)).orderBy(asc(teams.id)),
  ]);
  return Object.fromEntries(rows.map((row) => {
    const own = teamRows.filter((team) => team.entryId === row.entryId).map((team) => team.name).join(", ");
    const team = own || row.entry;
    // A senior team is named after its league ("1. līga · 1. līga"): the name once is enough.
    return [row.sourceId, [...(nameKey(team) === nameKey(row.championship) ? [] : [team]), row.championship, row.season].join(" · ")];
  }));
}

/** The names behind the ids a proposal carries (a missing roster row, a changed number or position, protocol rows). */
async function subjectLookupsOf(views: readonly ProposalView[]): Promise<SubjectLookups> {
  const inProtocols = protocolRowPeople(views);
  const playerIds = [...new Set([...inProtocols.players, ...views.flatMap((view) => {
    const playerId = view.kind === "roster_missing" ? (view.before as { playerId?: unknown } | null)?.playerId : undefined;
    return typeof playerId === "number" ? [playerId] : [];
  })])];
  const rowIds = views.flatMap((view) => {
    const rowId = /^entryroster:(\d+)\|/.exec(view.subjectKey)?.[1];
    return rowId === undefined ? [] : [Number(rowId)];
  });
  const [named, rows, coaches] = await Promise.all([
    playerIds.length === 0 ? [] : db.select({ id: players.id, name: players.name }).from(players).where(inArray(players.id, playerIds)),
    rowIds.length === 0 ? [] : db.select({ id: entryRosters.id, name: players.name }).from(entryRosters)
      .innerJoin(players, eq(players.id, entryRosters.playerId)).where(inArray(entryRosters.id, rowIds)),
    inProtocols.staff.length === 0 ? [] : db.select({ id: staff.id, name: staff.name }).from(staff).where(inArray(staff.id, inProtocols.staff)),
  ]);
  return {
    playerNames: Object.fromEntries(named.map((row) => [row.id, row.name])),
    rosterRowNames: Object.fromEntries(rows.map((row) => [row.id, row.name])),
    staffNames: Object.fromEntries(coaches.map((row) => [row.id, row.name])),
  };
}

async function loadLookups(views: readonly ProposalView[]): Promise<CardLookups> {
  const gameIds = gameIdsOf(views);
  const [names, connections, lines, venueRows, personCandidates, sidePlayers, existingPeople, staffNamesakes] = await Promise.all([
    loadConnectionNames(), readConnections(db),
    gameIds.length === 0 ? [] : loadGameLines(inArray(games.id, gameIds)),
    db.select({ id: venues.id, name: venues.name }).from(venues),
    currentCandidates(views), currentSidePlayers(views), existingPeopleOf(views), currentStaffNamesakes(views),
  ]);
  const [subjects, lastSeenAt, turnedDown, pageRows] = await Promise.all([
    subjectLookupsOf(views), lastSeenOf(views), turnedDownQuestions(db, views),
    gameIds.length === 0 ? [] : db.select({ gameId: gameSources.gameId, sourceId: gameSources.sourceId, type: sources.type, url: gameSources.url })
      .from(gameSources).innerJoin(sources, eq(sources.id, gameSources.sourceId)).where(and(inArray(gameSources.gameId, gameIds), isNotNull(gameSources.url))),
  ]);
  const gamePages: Record<number, { sourceId: number; type: string; url: string }[]> = {};
  for (const { gameId, sourceId, type, url } of pageRows) if (url) (gamePages[gameId] ??= []).push({ sourceId, type, url });
  return {
    connectionNames: Object.fromEntries(names),
    connectionContext: await loadConnectionContexts(),
    connectionInfo: Object.fromEntries(connections.map((conn) => [conn.sourceId, { sportId: conn.sportId, championshipId: conn.championshipId, enabled: conn.enabled, type: conn.type, teamUrl: conn.links[TEAM_LINK_NAME] }])),
    gameLabels: Object.fromEntries(lines.map((line) => [line.id, `${formatFullDate(line.date)} ${line.startTime}, ${line.home} – ${line.away}`])),
    venueNames: Object.fromEntries(venueRows.map((row) => [row.id, row.name])),
    gameSides: Object.fromEntries(lines.map((line) => [line.id, { home: line.home, away: line.away }])),
    gamePages, personCandidates, sidePlayers, existingPeople, staffNamesakes, lastSeenAt, turnedDown, ...subjects,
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

/** The latest answered, rejected and outdated proposals (newest first); `state` narrows them to one, `limit` is how many. */
export async function loadClosedProposals({ state, limit = CLOSED_LIMIT }: { state?: ClosedStateKey; limit?: number } = {}): Promise<ClosedProposal[]> {
  const [rows, names] = await Promise.all([
    db.select().from(syncProposals).where(state ? eq(syncProposals.status, CLOSED_STATES[state]) : ne(syncProposals.status, "open"))
      .orderBy(desc(syncProposals.resolvedAt), desc(syncProposals.id)).limit(limit),
    loadConnectionNames(),
  ]);
  const views = rows.map((row) => viewOf(row));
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
    questions: groupProposals(views, QUESTION_KINDS, info).length,
    suggestions: groupProposals(views, SUGGESTION_KINDS, info).length,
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
  const [applied, rejected, outdated, deletedGames] = await Promise.all([
    db.$count(syncProposals, eq(syncProposals.status, "applied")),
    db.$count(syncProposals, eq(syncProposals.status, "rejected")),
    db.$count(syncProposals, eq(syncProposals.status, "outdated")),
    db.$count(syncIgnoredGames),
  ]);
  return { closed: applied + rejected + outdated, byState: { piemerots: applied, noraidits: rejected, novecojis: outdated }, deletedGames };
}

// ---------------------------------------------------------------------------
// Connections and runs
// ---------------------------------------------------------------------------

export type ConnectionRow = {
  id: number; type: string; isScheduled: boolean; entryId: number; entryName: string; championshipName: string;
  lastRun: typeof syncRuns.$inferSelect | null; openQuestions: number;
  /** What that last run wrote. */
  lastRunChanges: RunChanges;
};

/** Every connection with its entry, its last run and how many questions wait for it. */
export async function loadConnectionRows(): Promise<ConnectionRow[]> {
  const rows = await db.select({
    id: sources.id, type: sources.type, isScheduled: sources.isScheduled, entryId: entries.id, entryName: entries.name, championshipName: championships.name, isEnabled: sources.isEnabled,
  }).from(sources).innerJoin(entries, eq(entries.id, sources.entryId)).innerJoin(championships, eq(championships.id, entries.championshipId))
    .orderBy(asc(sources.id));
  if (rows.length === 0) return [];
  const [open, runs] = await Promise.all([
    readOpenProposals(db),
    db.select().from(syncRuns).where(inArray(syncRuns.id, db.select({ id: max(syncRuns.id) }).from(syncRuns)
      .where(inArray(syncRuns.sourceId, rows.map((row) => row.id))).groupBy(syncRuns.sourceId))),
  ]);
  const info = Object.fromEntries(rows.map((row) => [row.id, { enabled: row.isEnabled }]));
  const changes = await loadRunChanges(runs);
  return rows.map((row) => {
    const lastRun = runs.find((run) => run.sourceId === row.id) ?? null;
    return { ...row, lastRun, lastRunChanges: (lastRun && changes[lastRun.id]) || NO_CHANGES, openQuestions: countQuestionsOf(open, row.id, info) };
  });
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

export type RunDetail = {
  run: typeof syncRuns.$inferSelect;
  sourceRows: (typeof syncRuns.$inferSelect)[];
  changes: JournalRow[];
  /** What each connection row wrote (all of it, unlike the capped list above). */
  rowChanges: Record<number, RunChanges>;
  hasMoreChanges: boolean;
  /** The run is still at work (a "running" row older than the right to write is a cut-off one). */
  going: boolean;
  /** Connections of the run's rows (their number is the key of its questions). */
  sourceIds: number[];
  /** What a run that goes on is reading now; null when it is over, or the server no longer knows (a restart). */
  live: LiveProgress | null;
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
  const live = going ? readProgress(run.id) : null;
  const rowChanges = await loadRunChanges(sourceRows, now);
  if (sourceIds.length === 0) return { run, sourceRows, changes: [], rowChanges, hasMoreChanges: false, going, sourceIds, live };
  // The run's own writes: the background (the sync) of its connections between its start and its end. A person's
  // answers are journalled as the connection's sync too and may fall inside the window, but they carry the person.
  const found = await db.select().from(auditLog).where(and(
    eq(auditLog.actor, "sync"), isNull(auditLog.actorUserId), inArray(auditLog.actorSourceId, sourceIds), gte(auditLog.createdAt, run.startedAt), lte(auditLog.createdAt, run.finishedAt ?? now),
  )).orderBy(asc(auditLog.id)).limit(RUN_CHANGES_LIMIT + 1);
  const changes = found.slice(0, RUN_CHANGES_LIMIT).map((row): JournalRow => ({
    id: row.id, createdAt: row.createdAt, actor: row.actor, userId: row.actorUserId, sourceId: row.actorSourceId, table: row.tableName, recordKey: row.recordKey, action: row.action,
    before: row.beforeJson ? JSON.parse(row.beforeJson) as Record<string, unknown> : null,
    after: row.afterJson ? JSON.parse(row.afterJson) as Record<string, unknown> : null,
    connection: row.actorSourceId === null ? null : names.get(row.actorSourceId) ?? `avots ${row.actorSourceId}`,
  }));
  return { run, sourceRows, changes, rowChanges, hasMoreChanges: found.length > RUN_CHANGES_LIMIT, going, sourceIds, live };
}

export const CHANGES_LIMIT = RUN_CHANGES_LIMIT;

/** The game-blocking and people questions in every status, as the load-waiting rules and the connect steps read them. */
async function readStepQuestions(executor: Executor, kinds: readonly ProposalKind[]): Promise<ConnectQuestion[]> {
  const rows = await executor.select({
    sourceId: syncProposals.sourceId, kind: syncProposals.kind, subjectKey: syncProposals.subjectKey, status: syncProposals.status,
    createdAt: syncProposals.createdAt, resolvedAt: syncProposals.resolvedAt, beforeJson: syncProposals.beforeJson,
    afterJson: syncProposals.afterJson,
  }).from(syncProposals).where(inArray(syncProposals.kind, [...kinds]));
  return rows.map(({ afterJson, ...row }) => ({
    ...row,
    before: row.beforeJson === null ? null : JSON.parse(row.beforeJson) as unknown,
    person: row.kind === "unknown_person" ? personOf(row.subjectKey, afterJson) : null,
  }));
}

/** Staff and players are separate lists, so one name in both is two people. Null when the question carries no name. */
function personOf(subjectKey: string, afterJson: string | null): string | null {
  const after = afterJson === null ? null : JSON.parse(afterJson) as { content?: { name?: unknown } } | null;
  const name = typeof after?.content?.name === "string" ? nameKey(after.content.name) : "";
  return name ? `${subjectKey.includes("|staff|") ? "staff" : "player"}|${name}` : null;
}

/** A save refused because the data changed after its check read the list and wrote nothing. */
const wroteSomething = () => and(inArray(syncRuns.status, ["success", "partial"]),
  or(isNull(syncRuns.errorText), notLike(syncRuns.errorText, `%${STALE_PREVIEW_TEXT}%`)));

/** Games that wait only for a load (waiting-games.ts); null when none does. */
export async function loadWaitingGames(executor: Executor = db): Promise<WaitingGames | null> {
  const [questions, loads, enabled] = await Promise.all([
    readStepQuestions(executor, GAME_BLOCKING_KINDS),
    executor.select({ sourceId: syncRuns.sourceId, startedAt: max(syncRuns.startedAt) }).from(syncRuns)
      .where(and(isNotNull(syncRuns.sourceId), wroteSomething())).groupBy(syncRuns.sourceId),
    executor.select({ id: sources.id }).from(sources).where(eq(sources.isEnabled, true)),
  ]);
  return waitingGames(questions, new Map(loads.map((row) => [row.sourceId!, row.startedAt!])), new Set(enabled.map((row) => row.id)));
}

const STEP_KINDS = QUESTION_KINDS.filter((kind) => stepOfKind(kind) !== null);

async function readConnectData(executor: Executor, sourceIds?: readonly number[]) {
  const wanted = sourceIds ? inArray(syncRuns.sourceId, [...sourceIds]) : isNotNull(syncRuns.sourceId);
  const [questions, loads] = await Promise.all([
    readStepQuestions(executor, STEP_KINDS),
    executor.select({
      sourceId: syncRuns.sourceId, status: syncRuns.status, startedAt: syncRuns.startedAt, finishedAt: syncRuns.finishedAt,
      good: sql<number>`coalesce(${wroteSomething()}, 0)`,
    }).from(syncRuns).where(wanted),
  ]);
  return { questions, loadsOf: (sourceId: number) => loads.filter((load) => load.sourceId === sourceId).map((load) => ({ ...load, good: Boolean(load.good) })) };
}

export type ConnectionWizard = ConnectState & {
  /** The load at work now, whichever connections it reads. */
  running: RunDetail | null;
  /** That load reads this connection. */
  readsThis: boolean;
  /** Open questions of the kinds the wizard does not ask. */
  otherQuestions: number;
  unfinished: boolean;
  /** No load of this connection ever ended well. */
  neverLoaded: boolean;
  /** Why the last load of this connection failed or was partial, as stored. */
  troubleText: string | null;
  /** Games linked to this connection. */
  games: number;
};

/** Where connecting a source stands. `runId`: the load the wizard started, which may not have its rows yet. */
export async function loadConnectionWizard(sourceId: number, runId: number | null = null, executor: Executor = db): Promise<ConnectionWizard> {
  const [{ questions, loadsOf }, latest, open, [lastRow], [source]] = await Promise.all([
    readConnectData(executor, [sourceId]),
    loadRunDetail(null),
    readOpenProposals(executor, [sourceId]),
    executor.select({ errorText: syncRuns.errorText }).from(syncRuns).where(eq(syncRuns.sourceId, sourceId)).orderBy(desc(syncRuns.id)).limit(1),
    executor.select({ enabled: sources.isEnabled }).from(sources).where(eq(sources.id, sourceId)),
  ]);
  const running = latest?.going ? latest : null;
  const readsThis = running !== null && (running.run.id === runId || running.sourceIds.includes(sourceId)
    || (running.live?.sources.some((source) => source.sourceId === sourceId) ?? false));
  const loads = loadsOf(sourceId);
  const state = connectState(sourceId, questions, loads, readsThis);
  const groups = groupProposals(open, QUESTION_KINDS, { [sourceId]: { enabled: source?.enabled } });
  // The people left are the rows step 5 lists: namesakes the page keeps apart are asked, so counted, apart.
  const peopleRows = groups.filter((group) => stepOfKind(group.members[0].kind) === 5).length;
  const { answered } = state.counts[5];
  return {
    ...state, running, readsThis,
    counts: { ...state.counts, 5: { answered, total: answered + peopleRows } },
    neverLoaded: !loads.some((load) => load.good),
    unfinished: isUnfinished(sourceId, questions, loads),
    otherQuestions: groups.filter((group) => stepOfKind(group.members[0].kind) === null).length,
    troubleText: state.trouble ? lastRow?.errorText ?? null : null,
    games: await executor.$count(gameSources, eq(gameSources.sourceId, sourceId)),
  };
}

/** The enabled connections still being connected (steps 2–4), for the «Turpināt pieslēgšanu» links. */
export async function loadUnfinishedConnections(executor: Executor = db): Promise<number[]> {
  const [{ questions, loadsOf }, enabled] = await Promise.all([
    readConnectData(executor),
    executor.select({ id: sources.id }).from(sources).where(eq(sources.isEnabled, true)).orderBy(asc(sources.id)),
  ]);
  return enabled.map((row) => row.id).filter((id) => isUnfinished(id, questions, loadsOf(id)));
}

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

/** A connection's latest run, when it last succeeded and how many runs since then have failed. */
async function loadRunState(sourceId: number) {
  const recent = await db.select({ status: syncRuns.status, startedAt: syncRuns.startedAt, errorText: syncRuns.errorText }).from(syncRuns)
    .where(eq(syncRuns.sourceId, sourceId)).orderBy(desc(syncRuns.id)).limit(STREAK_LIMIT);
  // A success older than the cap is found by a second look that stops at the first hit.
  const success = recent.find((run) => run.status === "success") ?? (recent.length < STREAK_LIMIT ? undefined
    : (await db.select({ startedAt: syncRuns.startedAt }).from(syncRuns)
      .where(and(eq(syncRuns.sourceId, sourceId), eq(syncRuns.status, "success"))).orderBy(desc(syncRuns.id)).limit(1))[0]);
  return { lastRun: recent[0] ?? null, lastSuccessAt: success?.startedAt ?? null, failedInARow: failedInARow(recent) };
}

/** The enabled connections, automatic and manual, and the latest whole load, as Sākums judges them
 *  (lib/admin-sync/home-summary.ts). */
export async function loadHomeSources(): Promise<{ sources: HomeSource[]; lastWholeRun: { status: string; startedAt: number; errorText: string | null } | null }> {
  const [rows, open, unfinished, [lastWholeRun]] = await Promise.all([
    db.select({ id: sources.id, type: sources.type, isScheduled: sources.isScheduled, createdAt: sources.createdAt, entryId: entries.id, entryName: entries.name })
      .from(sources).innerJoin(entries, eq(entries.id, sources.entryId)).where(eq(sources.isEnabled, true)).orderBy(asc(sources.id)),
    readOpenProposals(db),
    loadUnfinishedConnections(),
    db.select({ status: syncRuns.status, startedAt: syncRuns.startedAt, errorText: syncRuns.errorText }).from(syncRuns)
      .where(isNull(syncRuns.sourceId)).orderBy(desc(syncRuns.id)).limit(1),
  ]);
  const homeSources = await Promise.all(rows.map(async (row): Promise<HomeSource> => ({
    id: row.id, entryId: row.entryId, label: `${sourceTypeLabel(row.type)} · ${row.entryName}`,
    isScheduled: row.isScheduled, isUnfinished: unfinished.includes(row.id), createdAt: row.createdAt,
    ...await loadRunState(row.id),
    openQuestions: countQuestionsOf(open, row.id, {}),
  })));
  return { sources: homeSources, lastWholeRun: lastWholeRun ?? null };
}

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
    const { lastSuccessAt, failedInARow } = await loadRunState(row.id);
    return {
      id: row.id, entryId: row.entryId, label: `${sourceTypeLabel(row.type)} · ${row.entryName}`, lastSuccessAt, failedInARow,
      openQuestions: countQuestionsOf(open, row.id, {}),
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
