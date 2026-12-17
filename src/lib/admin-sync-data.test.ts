import assert from "node:assert/strict";
import { whoGameKey } from "@/lib/sync/keys";
import { and, eq, isNotNull, isNull } from "drizzle-orm";
import { before, describe, test } from "node:test";

import * as schema from "@/db/schema";
import {
  CLOSED_LIMIT, countClosedLists, countOpenProposals, loadClosedProposals, loadConnectionRows, loadConnectionWizard, loadGoalsComparison, loadQuestionBoard, loadRunDetail, loadSuggestionBoard,
  loadSyncStats,
} from "@/lib/admin-sync-data";
import { loadEntrySources } from "@/lib/admin-sports-data";
import { stepOfKind } from "@/lib/admin-sync/connect-steps";
import { createMapFetcher, type MapPage } from "@/lib/sync/fetch";
import { runSync } from "@/lib/sync/pipeline";
import { rejectProposal } from "@/lib/sync/proposals/answer";
import { createHarness } from "@/lib/sync/run/run-test-support";
import { startSyncRun } from "@/lib/sync/run/start";
import { insertDataset } from "../../test/dataset";
import { applySchema, db, TEST_ADMIN_ID, insertTestAdmin } from "../../test/db";
import { BLACK_TEAM_URL, CID, CLUBS, insertSyncData, ORANGE_TEAM_URL, type SyncData } from "../../test/sync-database";
import { lffProtocolPage, lffTeamPage, type PageGame } from "../../test/sync-pages";

// The loaders of the Ielāde screens on the site's own (in-memory) database, after one real run of the pipeline: the
// questions, the run and its journal rows, the connections list, the closed proposals and the goals comparison.
// Names are invented.

const date = "2026-06-21";
let sync: SyncData;
const stranger: PageGame = { id: "9030", date, time: "10:00", home: CLUBS.black, away: { name: "Svešie", clubId: "2999" }, protocol: "/speles/game-9030/" };
const played: PageGame = { id: "9001", date: "2026-05-31", time: "10:00", home: CLUBS.black, away: CLUBS.opponent, score: [1, 0], protocol: "/speles/game-9001/" };

before(async () => {
  await applySchema();
  await insertTestAdmin();
  const data = await insertDataset(db);
  sync = await insertSyncData(db, data);
  const pages: Record<string, MapPage> = {
    [BLACK_TEAM_URL]: lffTeamPage({ cid: CID, club: CLUBS.black, games: [played, stranger] }),
    [ORANGE_TEAM_URL]: lffTeamPage({ cid: CID, club: CLUBS.orange, games: [] }),
    "https://lff.lv/speles/game-9001/": lffProtocolPage({
      cid: CID, date: played.date, time: "10:00", home: CLUBS.black, away: CLUBS.opponent, score: [1, 0],
      events: [{ side: "home", kind: "goal", minute: 5, player: { name: "Nezināmais Vārtu Guvējs" } }], referees: [],
    }),
  };
  const harness = createHarness(db);
  // The journal stamps real time, so the run window (its start and end) must be real time too.
  harness.deps.now = Date.now;
  harness.deps.fetcher = createMapFetcher(pages);
  let later: (() => Promise<void>) | undefined;
  await startSyncRun({ kind: "all" }, null, harness.deps, runSync, (callback) => {
    later = callback;
  });
  await later!();
});

describe("the questions screen", () => {
  test("an unknown opponent and an unknown scorer are cards with the options they need", async () => {
    const { cards, options } = await loadQuestionBoard();
    const kinds = cards.map((card) => card.kind);
    assert.ok(kinds.includes("unknown_opponent"), kinds.join());
    const opponent = cards.find((card) => card.kind === "unknown_opponent")!;
    assert.ok(opponent.input.type === "opponent");
    assert.ok((options.opponents[opponent.input.sportId] ?? []).some((option) => option.id === sync.opponents.main), "the opponents of the sport");
    assert.ok((options.entries[opponent.input.championshipId] ?? []).some((option) => option.id === sync.entries.black), "the entries of the championship");
    assert.ok(options.venues.some((venue) => venue.id === sync.venue));
    assert.equal(opponent.connections.length, 1);
    assert.match(opponent.connections[0], /LFF/);
  });

  test("only the questions of the chosen connections", async () => {
    assert.deepEqual((await loadQuestionBoard([sync.sources.orange])).cards, []);
    assert.ok((await loadQuestionBoard([sync.sources.black])).cards.length > 0);
  });

  test("the suggestions screen has none here; the counts say so", async () => {
    assert.deepEqual((await loadSuggestionBoard()).cards, []);
    const counts = await countOpenProposals();
    assert.equal(counts.suggestions, 0);
    assert.ok(counts.questions > 0);
  });
});

describe("people in the questions", () => {
  test("where the name was read, and the namesake in «Vadība» with the role, by a name variant too", async () => {
    const created = Date.now();
    const [member] = await db.insert(schema.staff).values({ name: "Vārtu Meistars", birthdate: null, status: "active", isVisible: false, createdAt: created }).returning();
    await db.insert(schema.staffAliases).values({ ownerId: member.id, kind: "name", sourceType: null, value: "Guvējs Vārtu Nezināmais", createdAt: created });
    const [role] = await db.insert(schema.staffRoles).values({ name: "Vārtsargu treneris", createdAt: created }).returning();
    await db.insert(schema.staffPositions).values({ staffId: member.id, roleId: role.id, teamId: null, createdAt: created });
    const card = (await loadQuestionBoard()).cards.find((candidate) => candidate.kind === "unknown_person" && candidate.subject?.name === "Nezināmais Vārtu Guvējs")!;
    assert.equal(card.origin, "No LFF spēles protokola");
    assert.deepEqual(card.inStaff, ["Vadībā jau ir: Vārtu Meistars — Vārtsargu treneris"]);
  });
});

describe("runs and connections", () => {
  test("the latest run with its connection rows and its journal rows by the sync of those connections", async () => {
    const detail = await loadRunDetail(null);
    assert.ok(detail);
    assert.equal(detail.run.sourceId, null);
    assert.deepEqual(detail.sourceIds.sort(), [sync.sources.black, sync.sources.orange].sort());
    assert.equal(detail.sourceRows.length, 2);
    assert.ok(detail.changes.length > 0, "the run wrote a game");
    assert.ok(detail.changes.every((row) => row.actor === "sync" && row.connection !== null));
    assert.ok(detail.changes.some((row) => row.table === "games"));
    assert.equal(await loadRunDetail(999999), undefined);
    assert.equal((await loadRunDetail(detail.run.id))?.run.id, detail.run.id);
  });

  test("an answer a person gave while the run was going is not listed as the run's own change", async () => {
    const detail = (await loadRunDetail(null))!;
    const [row] = await db.insert(schema.auditLog).values({
      createdAt: detail.run.startedAt, actor: "sync", actorSourceId: sync.sources.black, actorUserId: TEST_ADMIN_ID,
      tableName: "games", recordKey: "1", action: "update", beforeJson: "{}", afterJson: "{}",
    }).returning({ id: schema.auditLog.id });
    assert.ok(!(await loadRunDetail(detail.run.id))!.changes.some((change) => change.id === row.id));
    await db.delete(schema.auditLog).where(eq(schema.auditLog.id, row.id));
  });

  test("the connections list: type, entry, last run and open questions", async () => {
    const rows = await loadConnectionRows();
    const black = rows.find((row) => row.id === sync.sources.black)!;
    assert.deepEqual([black.type, black.entryName, black.isScheduled], ["lff", CLUBS.black.name, true]);
    assert.ok(black.lastRun && black.lastRun.sourceId === black.id);
    assert.ok(black.openQuestions > 0);
    assert.equal(rows.find((row) => row.id === sync.sources.orange)!.openQuestions, 0);
  });
});

describe("open questions are counted as the rows listed", () => {
  test("one person asked about in two games is one, on every screen", async () => {
    const [asked] = (await db.select().from(schema.syncProposals).where(eq(schema.syncProposals.kind, "unknown_person")));
    const [game] = await db.select().from(schema.games).where(eq(schema.games.id, asked.gameId!));
    const [again] = await db.insert(schema.games).values({ ...game, id: undefined, date: "2026-05-24" }).returning();
    await db.insert(schema.syncProposals).values({
      ...asked, id: undefined, gameId: again.id, subjectKey: asked.subjectKey.replace(`who:game:${game.id}|`, `who:game:${again.id}|`),
    });
    const raw = (await db.select().from(schema.syncProposals).where(eq(schema.syncProposals.status, "open")))
      .filter((row) => row.sourceId === sync.sources.black);
    const { cards } = await loadQuestionBoard([sync.sources.black]);
    assert.equal(cards.length, raw.length - 1);
    assert.equal((await loadConnectionRows()).find((row) => row.id === sync.sources.black)!.openQuestions, cards.length);
    assert.equal((await loadSyncStats()).connections.find((row) => row.id === sync.sources.black)!.openQuestions, cards.length);
    const wizard = await loadConnectionWizard(sync.sources.black);
    assert.equal(wizard.counts[5].total - wizard.counts[5].answered, cards.filter((card) => stepOfKind(card.kind) === 5).length);
    assert.equal((await loadEntrySources(sync.entries.black)).find((row) => row.id === sync.sources.black)!.openProposals, cards.length);
    await db.delete(schema.syncProposals).where(eq(schema.syncProposals.gameId, again.id));
    await db.delete(schema.games).where(eq(schema.games.id, again.id));
  });
});

describe("a replacement of a protocol", () => {
  test("the card names the people of both protocols and says when the source last saw it", async () => {
    const [game] = await db.select({ id: schema.games.id }).from(schema.games).limit(1);
    const [player] = await db.select({ id: schema.players.id, name: schema.players.name }).from(schema.players).limit(1);
    const [coach] = await db.select({ id: schema.staff.id, name: schema.staff.name }).from(schema.staff).limit(1);
    const rows = (staffIds: number[], playerIds: number[]) => ({
      events: [], referees: [], staff: staffIds.map((staffId) => ({ side: "home", staffId, roleText: null })),
      lineups: playerIds.map((playerId) => ({ side: "home", playerId, number: 7, isStarter: true, isCaptain: false, isGoalkeeper: false })),
    });
    const at = Date.UTC(2026, 5, 2, 3, 15);
    const [added] = await db.insert(schema.syncProposals).values({
      sourceId: sync.sources.black, gameId: game.id, kind: "protocol_changed", subjectKey: `game:${game.id}|protocol`, message: "teksts",
      beforeJson: JSON.stringify({ version: null, rows: rows([], [player.id]) }), afterJson: JSON.stringify({ rows: rows([coach.id], []), deferred: [] }),
      status: "open", lastSeenAt: at, createdAt: at,
    }).returning({ id: schema.syncProposals.id });
    const [card] = (await loadSuggestionBoard()).cards;
    assert.deepEqual(card.protocol?.members[0].diff.changes.map((change) => [change.was, change.becomes]), [
      [`${player.name} · № 7`, null], [null, coach.name],
    ]);
    assert.match(card.seen ?? "", /02\.06\.2026.*06:15/);
    await db.delete(schema.syncProposals).where(eq(schema.syncProposals.id, added.id));
  });
});

describe("«which side?» of an own goal", () => {
  test("the card offers the players of the side that did not get the goal, as the loader read them", async () => {
    const [game] = await db.select({ id: schema.games.id, home: schema.games.homeEntryId }).from(schema.games)
      .where(and(isNotNull(schema.games.homeEntryId), isNull(schema.games.awayEntryId))).limit(1);
    const [player] = await db.select({ id: schema.players.id }).from(schema.players).limit(1);
    const [listed] = await db.select({ id: schema.entryRosters.id }).from(schema.entryRosters).where(eq(schema.entryRosters.entryId, game.home!)).limit(1);
    const rosterRow = listed ? null : (await db.insert(schema.entryRosters).values({ entryId: game.home!, playerId: player.id, createdAt: 1 })
      .returning({ id: schema.entryRosters.id }))[0];
    const roster = await db.select({ id: schema.entryRosters.playerId }).from(schema.entryRosters).where(eq(schema.entryRosters.entryId, game.home!));
    const content = { rowKind: "event", role: "main", side: null, kind: "own_goal", name: "Bez Puses", minute: 5 };
    const [added] = await db.insert(schema.syncProposals).values({
      sourceId: sync.sources.black, gameId: game.id, kind: "side_unknown", subjectKey: `side:game:${game.id}|event|main|null|x|0`, message: "teksts",
      beforeJson: JSON.stringify({ version: null }), afterJson: JSON.stringify({ content, deferred: { rowKind: "event", row: { kind: "own_goal", side: null } } }),
      status: "open", lastSeenAt: 1, createdAt: 1,
    }).returning({ id: schema.syncProposals.id });
    const card = (await loadQuestionBoard()).cards.find((candidate) => candidate.proposalId === added.id)!;
    assert.ok(card.input.type === "side");
    assert.equal(card.input.ownGoal, true);
    assert.equal(card.input.home, null);
    assert.deepEqual(card.input.away?.map((option) => option.id).sort((a, b) => a - b), roster.map((row) => row.id).sort((a, b) => a - b));
    await db.delete(schema.syncProposals).where(eq(schema.syncProposals.id, added.id));
    if (rosterRow) await db.delete(schema.entryRosters).where(eq(schema.entryRosters.id, rosterRow.id));
  });
});

describe("a replacement of a protocol with a question rejected before", () => {
  test("the card counts only the questions accepting it will ask", async () => {
    const [game] = await db.select({ id: schema.games.id }).from(schema.games).limit(1);
    const question = (name: string) => ({
      kind: "unknown_person", occurrence: { rowKind: "staff", role: "main", side: "home", hash: name, n: 0, of: 1 },
      content: { rowKind: "staff", role: "main", side: "home", name }, deferred: null,
    });
    const turned = question("Noraidits");
    const values = { sourceId: sync.sources.black, gameId: game.id, message: "teksts", lastSeenAt: 1, createdAt: 1 };
    const added = await db.insert(schema.syncProposals).values([
      { ...values, kind: "unknown_person", subjectKey: whoGameKey(game.id, turned.occurrence as never), afterJson: JSON.stringify({ content: turned.content, deferred: null, candidates: [], pending: [] }), status: "rejected", resolvedAt: 1 },
      { ...values, kind: "protocol_changed", subjectKey: `game:${game.id}|protocol`, beforeJson: JSON.stringify({ version: null, rows: {} }), afterJson: JSON.stringify({ rows: {}, deferred: [], questions: [turned, question("Jauns")] }), status: "open" },
    ]).returning({ id: schema.syncProposals.id });
    const card = (await loadSuggestionBoard()).cards.find((candidate) => candidate.proposalId === added[1].id)!;
    assert.equal(card.protocol?.members[0].diff.waitingQuestions, 1);
    for (const row of added) await db.delete(schema.syncProposals).where(eq(schema.syncProposals.id, row.id));
  });
});

describe("closed proposals and the comparison", () => {
  test("a rejected question moves to the closed list with its time", async () => {
    const { cards } = await loadQuestionBoard();
    const card = cards.find((candidate) => candidate.input.type === "rejectOnly") ?? cards.find((candidate) => candidate.kind === "unknown_opponent")!;
    assert.deepEqual(await rejectProposal({ proposalId: card.proposalId, version: card.version }, { userId: TEST_ADMIN_ID, afterCommit: () => {}, now: () => 5000 }), { ok: true });
    const closed = await loadClosedProposals();
    assert.equal(closed[0].id, card.proposalId);
    assert.deepEqual([closed[0].status, closed[0].resolvedAt], ["rejected", 5000]);
    assert.match(closed[0].connection, /LFF/);
  });

  test("the closed list: narrowed to one state, a bigger limit shows more, and the counts add up", async () => {
    const counts = await countClosedLists();
    assert.equal(counts.closed, counts.byState.piemerots + counts.byState.noraidits + counts.byState.novecojis);
    const rejected = await loadClosedProposals({ state: "noraidits" });
    assert.equal(rejected.length, counts.byState.noraidits);
    assert.ok(rejected.every((row) => row.status === "rejected"));
    const all = await loadClosedProposals();
    const one = await loadClosedProposals({ limit: 1 });
    assert.equal(one.length, Math.min(1, counts.closed));
    assert.equal(all.length, Math.min(CLOSED_LIMIT, counts.closed));
  });

  test("the goals of the team page against our protocols: per player, only of the games this connection links", async () => {
    const { striker, midfielder } = sync.players;
    const [strikerRow] = await db.select().from(schema.players).where(eq(schema.players.id, striker));
    const [midfielderRow] = await db.select().from(schema.players).where(eq(schema.players.id, midfielder));
    const blackGame = await db.select().from(schema.games).where(eq(schema.games.homeEntryId, sync.entries.black));
    const linkedGame = blackGame.find((game) => game.date === played.date)!;
    // A game added by hand (no link to this source) with a goal of the striker: it must not count.
    const gameFields: Partial<typeof linkedGame> = { ...linkedGame };
    delete gameFields.id;
    const [handGame] = await db.insert(schema.games).values({ ...(gameFields as typeof linkedGame), date: "2026-04-01", homeScore: 1, awayScore: 0 }).returning();
    const at = { createdAt: 1 };
    await db.insert(schema.gameEvents).values([
      { gameId: linkedGame.id, side: "home", kind: "goal", minute: 10, playerId: striker, ...at },
      { gameId: linkedGame.id, side: "home", kind: "goal", minute: 20, playerId: striker, ...at },
      { gameId: linkedGame.id, side: "home", kind: "goal", minute: 30, playerId: midfielder, ...at },
      { gameId: handGame.id, side: "home", kind: "goal", minute: 5, playerId: striker, ...at },
    ]);
    const roster = [
      { personId: "70001", name: strikerRow.name, birthDate: "2011-04-02", goals: 2 },
      { personId: "70002", name: midfielderRow.name, birthDate: "2011-07-19", goals: 3 },
      { personId: "70099", name: "Nezināmais Rezerves", birthDate: "2012-02-02", goals: 1 },
    ];
    const fetcher = createMapFetcher({ [BLACK_TEAM_URL]: lffTeamPage({ cid: CID, club: CLUBS.black, games: [], roster }) });
    const result = await loadGoalsComparison(sync.sources.black, fetcher);
    assert.ok("rows" in result, JSON.stringify(result));
    const byName = Object.fromEntries(result.rows.map((row) => [row.name, [row.source, row.ours, row.status]]));
    assert.deepEqual(byName, {
      [strikerRow.name]: [2, 2, "same"],
      [midfielderRow.name]: [3, 1, "differs"],
      "Nezināmais Rezerves": [1, null, "sourceOnly"],
    });
    assert.deepEqual(await loadGoalsComparison(987654, fetcher), { error: "Salīdzināšana pieejama tikai LFF pieslēgumam ar komandas lapas saiti." });
    const failed = await loadGoalsComparison(sync.sources.black, createMapFetcher({ [BLACK_TEAM_URL]: { status: 503 } }));
    assert.ok("error" in failed && failed.error.startsWith("Lapa nav nolasīta"));
  });
});

test("the schema of the test database has the tables the loaders read", () => {
  assert.ok(schema.syncProposals && schema.syncRuns && schema.auditLog);
});
