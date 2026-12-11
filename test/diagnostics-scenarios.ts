import { and, eq } from "drizzle-orm";

import * as schema from "@/db/schema";
import { withWrite } from "@/lib/write/audit-write";

import type { DiagnosticsFixture } from "./diagnostics-fixture";

// The three questions of the acceptance of the diagnostics bundle, as invented data. A new helper with only the exported
// zip must answer each question; the answers (with the rows that show them) are in SCENARIO_ANSWERS and are checked
// by src/lib/diagnostics/acceptance.test.ts on the same export. All names and dates are made up.

const afterCommit = () => {};
const at = (date: string, time: string) => Date.parse(`${date}T${time}:00Z`);

export const SCENARIO_QUESTIONS = [
  "Why did the game of 2026-09-14, Black against Orange, not get moved?",
  "Who changed the start time of the game of 2026-05-03, and when, and why does the sync not put it back?",
  "Why was the run of the 12th (2026-11-12) partial?",
] as const;

export type ScenarioIds = { movedGame: number; timeGame: number; blackRun: number; partialRun: number };

export async function seedAcceptanceScenarios(fixture: DiagnosticsFixture): Promise<ScenarioIds> {
  const { database, sync } = fixture;
  const one = async <Row>(rows: Promise<Row[]>) => (await rows)[0];
  const created = { createdAt: at("2026-01-01", "00:00") };

  // 1. Black reported the game as postponed, Orange's list answered 503: the run read only one side of a shared game.
  const movedGame = (await one(database.insert(schema.games).values({
    homeEntryId: sync.entries.black, awayEntryId: sync.entries.orange, venueId: sync.venue, date: "2026-09-14", startTime: "18:00", ...created,
  }).returning())).id;
  await database.insert(schema.gameSources).values([
    // Black listed the game in the run of the 12th (last_seen_at moves even though the game waits), Orange did not.
    { gameId: movedGame, sourceId: sync.sources.black, externalId: "910001", lastSeenAt: at("2026-09-12", "06:00") + 1_400, ...created },
    { gameId: movedGame, sourceId: sync.sources.orange, externalId: "910001", lastSeenAt: at("2026-09-10", "06:00"), ...created },
  ]);
  const blackRun = (await one(database.insert(schema.syncRuns).values({
    status: "partial", startedAt: at("2026-09-12", "06:00"), finishedAt: at("2026-09-12", "06:00") + 4_000, ...created,
  }).returning())).id;
  await database.insert(schema.syncRuns).values([
    { sourceId: sync.sources.black, status: "success", startedAt: at("2026-09-12", "06:00") + 100, finishedAt: at("2026-09-12", "06:00") + 1_500, proposalsCount: 0, ...created },
    { sourceId: sync.sources.orange, status: "error", startedAt: at("2026-09-12", "06:00") + 1_600, finishedAt: at("2026-09-12", "06:00") + 3_900, errorText: "lapa 1 nav nolasīta: HTTP 503", ...created },
  ]);
  await database.insert(schema.syncRequests).values([
    { runId: blackRun, sourceId: sync.sources.black, startedAt: at("2026-09-12", "06:00") + 100, purpose: "list", host: "lff.lv", path: "/black", httpStatus: 200, outcome: "ok", durationMs: 800, responseBytes: 52_000, ...created },
    { runId: blackRun, sourceId: sync.sources.orange, startedAt: at("2026-09-12", "06:00") + 1_600, purpose: "list", host: "lff.lv", path: "/orange", httpStatus: 503, outcome: "http_error", durationMs: 2_200, responseBytes: 310, ...created },
  ]);

  // 2. The admin moved the game's start; the next LFF read still says the old time and is only a question.
  const timeGame = (await one(database.insert(schema.games).values({
    homeEntryId: sync.entries.black, awayOpponentId: sync.opponents.main, venueId: sync.venue, date: "2026-05-03", startTime: "12:00", ...created,
  }).returning())).id;
  await database.insert(schema.gameSources).values({ gameId: timeGame, sourceId: sync.sources.black, externalId: "910002", lastSeenAt: at("2026-05-01", "06:00"), ...created });
  await withWrite({ actor: "admin", userId: fixture.adminIds[0], afterCommit }, (writer) => writer.update(schema.games, { id: timeGame }, { startTime: "14:00" }), database);
  // The write layer stamps the journal row with the real clock: date it as the story says, before the sync's read.
  await database.update(schema.auditLog).set({ createdAt: at("2026-05-01", "12:00") })
    .where(and(eq(schema.auditLog.tableName, "games"), eq(schema.auditLog.recordKey, String(timeGame))));
  await database.insert(schema.syncProposals).values({
    sourceId: sync.sources.black, gameId: timeGame, kind: "manual_differs", subjectKey: `game:${timeGame}|start_time`,
    message: "start_time", beforeJson: JSON.stringify({ start_time: "14:00" }), afterJson: JSON.stringify({ start_time: "12:00" }),
    status: "open", lastSeenAt: at("2026-05-02", "06:00"), createdAt: at("2026-05-02", "06:00"),
  });

  // 3. One row of the Black list had a result mark nobody knows (its code is in the error text): that
  // connection is partial, nothing else is.
  const partialRun = (await one(database.insert(schema.syncRuns).values({
    status: "partial", startedAt: at("2026-11-12", "06:00"), finishedAt: at("2026-11-12", "06:00") + 5_000, ...created,
  }).returning())).id;
  await database.insert(schema.syncRuns).values([
    { sourceId: sync.sources.black, status: "partial", startedAt: at("2026-11-12", "06:00") + 100, finishedAt: at("2026-11-12", "06:00") + 2_000, errorText: "lapa 1: 1 nenolasīti ieraksti (unknownResultMark)", ...created },
    { sourceId: sync.sources.orange, status: "success", startedAt: at("2026-11-12", "06:00") + 2_100, finishedAt: at("2026-11-12", "06:00") + 4_900, ...created },
  ]);
  await database.insert(schema.syncRequests).values([
    { runId: partialRun, sourceId: sync.sources.black, startedAt: at("2026-11-12", "06:00") + 100, purpose: "list", host: "lff.lv", path: "/black", httpStatus: 200, outcome: "ok", durationMs: 900, responseBytes: 53_000, ...created },
    { runId: partialRun, sourceId: sync.sources.orange, startedAt: at("2026-11-12", "06:00") + 2_100, purpose: "list", host: "lff.lv", path: "/orange", httpStatus: 200, outcome: "ok", durationMs: 700, responseBytes: 41_000, ...created },
  ]);
  return { movedGame, timeGame, blackRun, partialRun };
}
