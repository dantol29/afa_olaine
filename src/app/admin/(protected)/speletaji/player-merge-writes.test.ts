import assert from "node:assert/strict";
import { before, describe, test } from "node:test";

import { asc, eq, gt, sql } from "drizzle-orm";

import * as schema from "@/db/schema";
import { MERGE_STALE_MESSAGE } from "@/lib/admin-directory-write";
import { MERGE_REFERENCES } from "@/lib/admin-merge/references";
import { mergedNoteOf, type PlayerMergePlan } from "@/lib/admin-merge/player-merge-plan";
import { findBlockingReferences } from "@/lib/admin-references";
import { loadMergedPlayerId } from "@/lib/public-profile-data";
import { withWrite } from "@/lib/write/audit-write";

import { applySchema, db, TEST_ADMIN_ID, insertTestAdmin } from "../../../../../test/db";
import { type Dataset, insertDataset } from "../../../../../test/dataset";
import { formData } from "../../../../../test/form";
import { mergedProfilePaths, mergePlayers, planPlayerMerge } from "./player-merge-writes";

// "Apvienot spēlētājus" on the site's database: the plan, the admin's choices and the one write that moves every
// reference to B onto A, resolves each unique conflict the way the admin chose, keeps the journal (all rows by the
// admin; the moves and deletions with the merge mark, the admin's own choices without it) and deletes B. Each test
// makes its own invented players; teams, seasons, entries and games come from the shared dataset.

let data: Dataset;
const afterCommit = () => {};
const by = { userId: TEST_ADMIN_ID, afterCommit };
const at = { createdAt: Date.UTC(2026, 0, 1) };
let serial = 0;

type PlayerValues = Partial<typeof schema.players.$inferInsert>;

async function newPlayer(values: PlayerValues = {}) {
  serial += 1;
  const [row] = await db.insert(schema.players).values({
    name: `Izdomāts Spēlētājs${"a".repeat(serial)}`, birthdate: "2011-05-05", status: "active", isVisible: true, ...at, ...values,
  }).returning();
  return row;
}

/** A and B with the same name and birthdate: no warning unless the test adds a sign of two people. */
async function pair(a: PlayerValues = {}, b: PlayerValues = {}) {
  const kept = await newPlayer(a);
  const merged = await newPlayer({ name: kept.name, birthdate: kept.birthdate, ...b });
  return { a: kept.id, b: merged.id };
}

async function planOf(a: number, b: number): Promise<PlayerMergePlan> {
  const result = await planPlayerMerge(a, b, db);
  assert.ok("ok" in result, JSON.stringify(result));
  return result.ok;
}

async function merge(a: number, b: number, plan: PlayerMergePlan, fields: Record<string, string> = {}) {
  return mergePlayers(a, formData({ mergedId: String(b), version: plan.version, ...fields }), by);
}

const lastAuditId = async () => (await db.select().from(schema.auditLog).orderBy(asc(schema.auditLog.id))).at(-1)?.id ?? 0;
const journalSince = async (from: number) => (await db.select().from(schema.auditLog).where(gt(schema.auditLog.id, from)).orderBy(asc(schema.auditLog.id)))
  .map((row) => ({
    actor: row.actor, table: row.tableName, action: row.action, key: row.recordKey,
    after: row.afterJson === null ? null : JSON.parse(row.afterJson) as Record<string, unknown>,
  }));
const playerRow = async (id: number) => (await db.select().from(schema.players).where(eq(schema.players.id, id)))[0];
const teamRowsOf = (playerId: number) => db.select().from(schema.teamRosters).where(eq(schema.teamRosters.playerId, playerId));
const entryRowsOf = (playerId: number) => db.select().from(schema.entryRosters).where(eq(schema.entryRosters.playerId, playerId));
const lineupRowsOf = (playerId: number) => db.select().from(schema.gameLineups).where(eq(schema.gameLineups.playerId, playerId));

before(async () => {
  await applySchema();
  await insertTestAdmin();
  data = await insertDataset(db);
});

describe("player merge: every reference moves", () => {
  test("every table of MERGE_REFERENCES.players is moved to A, B's name becomes a variant, B is deleted; journal by the admin with the mark", async () => {
    const { a, b } = await pair({ name: "Ilmārs Kopējais" }, { name: "Ilmārs Kopējais Jr", adminNote: "no Viola" });
    await db.insert(schema.teamRosters).values({ playerId: b, teamId: data.teams.futsalU15, seasonId: data.seasons.futsal, number: 5, ...at });
    await db.insert(schema.entryRosters).values({ entryId: data.entries.second, playerId: b, number: 5, ...at });
    await db.insert(schema.gameLineups).values({ gameId: data.games.derby, side: "away", playerId: b, number: 5, ...at });
    await db.insert(schema.gameEvents).values([
      { gameId: data.games.derby, kind: "goal", side: "away", playerId: b, ...at },
      { gameId: data.games.derby, kind: "substitution", side: "away", playerId: data.players.senior, secondPlayerId: b, ...at },
    ]);
    const [linkedStaff] = await db.insert(schema.staff).values({ name: "Ilmārs Kopējais", status: "active", isVisible: false, playerId: b, ...at }).returning();
    await db.insert(schema.playerAliases).values([
      { ownerId: b, kind: "external_id", sourceType: "lff", value: "880001", ...at },
      { ownerId: b, kind: "name", sourceType: null, value: "I. Kopējais", ...at },
    ]);

    const plan = await planOf(a, b);
    assert.deepEqual(plan.conflicts, []);
    assert.deepEqual(plan.warnings, []);
    assert.deepEqual(Object.fromEntries(plan.moves.map((move) => [move.table, move.count])), {
      team_rosters: 1, entry_rosters: 1, game_lineups: 1, game_events: 2, staff: 1, player_aliases: 2,
    });
    assert.deepEqual(plan.fields, ["name"]);

    const from = await lastAuditId();
    assert.deepEqual(await merge(a, b, plan), { ok: { keptId: a, mergedId: b } });

    for (const { table, column } of MERGE_REFERENCES.players) {
      assert.deepEqual(await db.select().from(table).where(eq(column, b)), [], `nothing of ${column.name} points at B`);
    }
    assert.deepEqual(await findBlockingReferences(db, schema.players, b), []);
    assert.equal(await playerRow(b), undefined);
    assert.equal((await teamRowsOf(a)).length, 1);
    assert.equal((await entryRowsOf(a)).length, 1);
    assert.equal((await lineupRowsOf(a)).length, 1);
    const events = await db.select().from(schema.gameEvents).where(eq(schema.gameEvents.gameId, data.games.derby));
    assert.deepEqual(events.map((event) => [event.playerId, event.secondPlayerId]).sort(), [[a, null], [data.players.senior, a]].sort());
    assert.equal((await db.select().from(schema.staff).where(eq(schema.staff.id, linkedStaff.id)))[0].playerId, a);
    const aliases = await db.select().from(schema.playerAliases).where(eq(schema.playerAliases.ownerId, a));
    assert.deepEqual(aliases.map((alias) => `${alias.kind}:${alias.value}`).sort(), ["external_id:880001", "name:I. Kopējais", "name:Ilmārs Kopējais Jr"]);
    assert.equal((await playerRow(a)).adminNote, `Apvienots ar #${b}: no Viola`, "B's note appended");

    const journal = await journalSince(from);
    assert.ok(journal.every((row) => row.actor === "admin"));
    const marked = journal.filter((row) => row.after?.merge === b);
    assert.deepEqual(journal.filter((row) => row.after?.merge !== b).map((row) => `${row.table} ${row.action} ${row.key}`), [`players update ${a}`],
      "only the admin's own choice (the note) is unmarked");
    assert.deepEqual(marked.map((row) => `${row.table} ${row.action}`), [
      "team_rosters update", "entry_rosters update", "game_lineups update", "game_events update", "game_events update", "staff update",
      "player_aliases update", "player_aliases update", "player_aliases create", "players delete",
    ]);
    assert.deepEqual(marked.at(-1), { actor: "admin", table: "players", action: "delete", key: String(b), after: { merge: b, merge_into: a } });
  });

  test("a repeat save of the same plan is refused: B is gone", async () => {
    const { a, b } = await pair();
    const plan = await planOf(a, b);
    assert.ok("ok" in await merge(a, b, plan));
    const from = await lastAuditId();
    const again = await merge(a, b, plan);
    assert.ok("error" in again && /vairs nav atrasts/.test(again.error), JSON.stringify(again));
    assert.equal(await lastAuditId(), from);
  });

  test("a plan made stale by a new goal of B in another tab is refused; nothing is written", async () => {
    const { a, b } = await pair();
    const plan = await planOf(a, b);
    await withWrite({ actor: "admin", userId: TEST_ADMIN_ID, afterCommit }, (writer) => writer.insert(schema.gameEvents, { gameId: data.games.derby, kind: "goal", side: "home", playerId: b, createdAt: Date.now() }), db);
    const from = await lastAuditId();
    const refused = await merge(a, b, plan);
    assert.ok("error" in refused && refused.error === MERGE_STALE_MESSAGE);
    assert.equal(await lastAuditId(), from);
    assert.ok(await playerRow(b));
    assert.equal(refused.plan?.moves.find((move) => move.table === "game_events")?.count, 1, "the fresh plan comes with the refusal");
    assert.notEqual(refused.plan?.version, plan.version);
    assert.ok("ok" in await merge(a, b, refused.plan!), "the fresh plan saves");
  });

  test("an error at the last step rolls back everything: data, journal and the sync's proposals", async () => {
    const { a, b } = await pair();
    await db.insert(schema.teamRosters).values({ playerId: b, teamId: data.teams.main, seasonId: data.seasons.football, ...at });
    await db.insert(schema.gameEvents).values({ gameId: data.games.derby, kind: "goal", side: "home", playerId: b, ...at });
    const plan = await planOf(a, b);
    const tables = [schema.teamRosters, schema.gameEvents, schema.players, schema.playerAliases, schema.auditLog, schema.syncProposals];
    const dump = async () => Promise.all(tables.map((table) => db.select().from(table)));
    const before = await dump();
    // The deletion of B is the last write of the merge: a trigger makes it fail.
    await db.run(sql.raw(`CREATE TRIGGER refuse_merged BEFORE DELETE ON players WHEN old.id = ${b} BEGIN SELECT RAISE(ABORT, 'test refusal'); END`));
    let calls = 0;
    try {
      await assert.rejects(mergePlayers(a, formData({ mergedId: String(b), version: plan.version }), { userId: TEST_ADMIN_ID, afterCommit: () => { calls += 1; } }), (error: Error) => /test refusal/.test(String((error.cause as Error | undefined)?.message ?? error.message)));
    } finally {
      await db.run(sql.raw("DROP TRIGGER refuse_merged"));
    }
    assert.deepEqual(await dump(), before);
    assert.equal(calls, 0, "no cache reset after a rollback");
  });

  test("the cache reset runs once after the commit and covers both profiles", async () => {
    const { a, b } = await pair();
    const plan = await planOf(a, b);
    let calls = 0;
    const result = await mergePlayers(a, formData({ mergedId: String(b), version: plan.version }), { userId: TEST_ADMIN_ID, afterCommit: () => { calls += 1; } });
    assert.ok("ok" in result);
    assert.equal(calls, 1);
    assert.deepEqual(mergedProfilePaths(a, b), [`/speletaji/${a}`, `/speletaji/${b}`]);
    const refused = await mergePlayers(a, formData({ mergedId: String(b), version: plan.version }), { userId: TEST_ADMIN_ID, afterCommit: () => { calls += 1; } });
    assert.ok("error" in refused);
    assert.equal(calls, 1, "a refused merge resets nothing");
  });

  test("merging a player into themself, or a missing player, is refused", async () => {
    const { a } = await pair();
    assert.deepEqual(await planPlayerMerge(a, a, db), { error: "Spēlētāju nevar apvienot pašu ar sevi." });
    assert.ok("error" in await planPlayerMerge(a, 999999, db));
  });
});

describe("player merge: unique conflicts", () => {
  test("team roster, keep A: B's row is deleted, A's empty fields are filled from it by the admin (unmarked)", async () => {
    const { a, b } = await pair();
    const [rowA] = await db.insert(schema.teamRosters).values({ playerId: a, teamId: data.teams.main, seasonId: data.seasons.football, number: 7, ...at }).returning();
    const [rowB] = await db.insert(schema.teamRosters).values({ playerId: b, teamId: data.teams.main, seasonId: data.seasons.football, position: "Pussargs", photoId: data.photos.shared, hasLeft: true, ...at }).returning();
    const plan = await planOf(a, b);
    assert.deepEqual(plan.conflicts.map((conflict) => [conflict.key, conflict.a.rowId, conflict.b.rowId]), [[`team_rosters:${data.teams.main}-${data.seasons.football}`, rowA.id, rowB.id]]);
    assert.deepEqual(plan.warnings, [], "B has left: not both active in the team");

    const unanswered = await merge(a, b, plan);
    assert.ok("error" in unanswered && unanswered.error.startsWith("Izvēlieties, kuru rindu paturēt"), JSON.stringify(unanswered));

    const from = await lastAuditId();
    assert.ok("ok" in await merge(a, b, plan, { [`conflict:${plan.conflicts[0].key}`]: "a" }));
    const [kept] = await teamRowsOf(a);
    assert.deepEqual([kept.id, kept.number, kept.position, kept.photoId, kept.hasLeft], [rowA.id, 7, "Pussargs", data.photos.shared, false]);
    const journal = await journalSince(from);
    assert.deepEqual(journal.filter((row) => row.table === "team_rosters").map((row) => [row.action, Number(row.key), row.after?.merge ?? null]), [
      ["delete", rowB.id, b], ["update", rowA.id, null],
    ], "deleted first (marked), then the fill (the admin's)");
  });

  test("team roster, keep B: A's row is deleted first, B's row moves to A and takes A's number", async () => {
    const { a, b } = await pair();
    const [rowA] = await db.insert(schema.teamRosters).values({ playerId: a, teamId: data.teams.main, seasonId: data.seasons.football, number: 7, ...at }).returning();
    const [rowB] = await db.insert(schema.teamRosters).values({ playerId: b, teamId: data.teams.main, seasonId: data.seasons.football, position: "Pussargs", ...at }).returning();
    const plan = await planOf(a, b);
    assert.ok(plan.warnings.some((warning) => warning.startsWith("Abi ir komandas sastāvā")), "both active: a sign of two people");
    const noTick = await merge(a, b, plan, { [`conflict:${plan.conflicts[0].key}`]: "b" });
    assert.ok("error" in noTick && /Tas ir viens cilvēks/.test(noTick.error));

    const from = await lastAuditId();
    assert.ok("ok" in await merge(a, b, plan, { [`conflict:${plan.conflicts[0].key}`]: "b", confirmed: "on" }));
    const [kept] = await teamRowsOf(a);
    assert.deepEqual([kept.id, kept.number, kept.position], [rowB.id, 7, "Pussargs"]);
    assert.deepEqual((await journalSince(from)).filter((row) => row.table === "team_rosters").map((row) => [row.action, Number(row.key), row.after?.merge ?? null]), [
      ["delete", rowA.id, b], ["update", rowB.id, b], ["update", rowB.id, null],
    ]);
  });

  async function entryConflict() {
    const { a, b } = await pair();
    const [rowA] = await db.insert(schema.entryRosters).values({ entryId: data.entries.second, playerId: a, ...at }).returning();
    // B's row: the admin typed the position, the number came from the migration (system).
    const [rowB] = await withWrite({ actor: "system", afterCommit }, (writer) => writer.insert(schema.entryRosters, { entryId: data.entries.second, playerId: b, number: 3, createdAt: Date.now() }), db)
      .then((row) => [row]);
    await withWrite({ actor: "admin", userId: TEST_ADMIN_ID, afterCommit }, (writer) => writer.update(schema.entryRosters, { id: rowB.id }, { position: "Aizsargs" }), db);
    const [source] = await db.insert(schema.sources).values({ entryId: data.entries.second, type: "lff", isEnabled: false, ...at }).returning();
    const question = (rowId: number) => ({
      sourceId: source.id, kind: "manual_differs", subjectKey: `entryroster:${rowId}|position`, message: "?", beforeJson: "\"x\"", afterJson: "\"y\"",
      lastSeenAt: 1, ...at,
    });
    const [questionA] = await db.insert(schema.syncProposals).values(question(rowA.id)).returning();
    const [questionB] = await db.insert(schema.syncProposals).values(question(rowB.id)).returning();
    return { a, b, rowA, rowB, questionA, questionB };
  }
  const statusOf = async (id: number) => (await db.select().from(schema.syncProposals).where(eq(schema.syncProposals.id, id)))[0].status;

  test("entry roster, keep A: B's row deleted, its number and the admin's position copied, its open question closed", async () => {
    const { a, b, rowA, questionA, questionB } = await entryConflict();
    const plan = await planOf(a, b);
    assert.deepEqual(plan.conflicts.map((conflict) => [conflict.table, conflict.proposals]), [["entry_rosters", { a: 1, b: 1 }]]);
    assert.ok(plan.warnings.some((warning) => warning.startsWith("Abi vienā pieteikumā")));
    assert.ok("ok" in await merge(a, b, plan, { [`conflict:${plan.conflicts[0].key}`]: "a", confirmed: "on" }));
    const [kept] = await entryRowsOf(a);
    assert.deepEqual([kept.id, kept.number, kept.position], [rowA.id, 3, "Aizsargs"]);
    assert.deepEqual([await statusOf(questionA.id), await statusOf(questionB.id)], ["open", "outdated"]);
  });

  test("entry roster, keep B: A's row deleted and its question closed, B's row moves", async () => {
    const { a, b, rowB, questionA, questionB } = await entryConflict();
    const plan = await planOf(a, b);
    assert.ok("ok" in await merge(a, b, plan, { [`conflict:${plan.conflicts[0].key}`]: "b", confirmed: "on" }));
    const [kept] = await entryRowsOf(a);
    assert.deepEqual([kept.id, kept.number, kept.position], [rowB.id, 3, "Aizsargs"]);
    assert.deepEqual([await statusOf(questionA.id), await statusOf(questionB.id)], ["outdated", "open"]);
  });

  test("entry roster: a position the sync wrote on the deleted row is not copied (it stays the sync's to write)", async () => {
    const { a, b } = await pair();
    await db.insert(schema.entryRosters).values({ entryId: data.entries.second, playerId: a, ...at });
    const [rowB] = await db.insert(schema.entryRosters).values({ entryId: data.entries.second, playerId: b, ...at }).returning();
    const [source] = await db.insert(schema.sources).values({ entryId: data.entries.second, type: "lff", isEnabled: false, ...at }).returning();
    await withWrite({ actor: "sync", sourceId: source.id, userId: null, afterCommit }, (writer) => writer.update(schema.entryRosters, { id: rowB.id }, { position: "Uzbrucējs" }), db);
    const plan = await planOf(a, b);
    assert.ok("ok" in await merge(a, b, plan, { [`conflict:${plan.conflicts[0].key}`]: "a", confirmed: "on" }));
    assert.equal((await entryRowsOf(a))[0].position, null);
  });

  for (const side of ["a", "b"] as const) {
    test(`game lineup, keep ${side.toUpperCase()}: the other line is deleted, the kept one is not changed (a protocol line), warning shown`, async () => {
      const { a, b } = await pair();
      const [rowA] = await db.insert(schema.gameLineups).values({ gameId: data.games.derby, side: "home", playerId: a, number: 8, ...at }).returning();
      const [rowB] = await db.insert(schema.gameLineups).values({ gameId: data.games.derby, side: "away", playerId: b, isCaptain: true, ...at }).returning();
      const plan = await planOf(a, b);
      assert.ok(plan.warnings.some((warning) => /Abi vienā spēlē .* tie ir divi cilvēki\?/.test(warning)), JSON.stringify(plan.warnings));
      const from = await lastAuditId();
      assert.ok("ok" in await merge(a, b, plan, { [`conflict:${plan.conflicts[0].key}`]: side, confirmed: "on" }));
      const [kept] = await lineupRowsOf(a);
      const expected = side === "a" ? [rowA.id, "home", 8, false] : [rowB.id, "away", null, true];
      assert.deepEqual([kept.id, kept.side, kept.number, kept.isCaptain], expected);
      assert.ok((await journalSince(from)).filter((row) => row.table === "game_lineups").every((row) => row.after?.merge === b), "every lineup row marked");
    });
  }

  for (const side of ["a", "b"] as const) {
    test(`staff link, keep ${side.toUpperCase()}'s: the other staff record stays, unlinked`, async () => {
      const { a, b } = await pair();
      const [staffA] = await db.insert(schema.staff).values({ name: "Vadītājs A", status: "active", isVisible: false, playerId: a, ...at }).returning();
      const [staffB] = await db.insert(schema.staff).values({ name: "Vadītājs B", status: "active", isVisible: false, playerId: b, ...at }).returning();
      const plan = await planOf(a, b);
      assert.deepEqual(plan.conflicts.map((conflict) => conflict.key), ["staff"]);
      assert.ok("ok" in await merge(a, b, plan, { "conflict:staff": side }));
      const links = Object.fromEntries((await db.select().from(schema.staff)).filter((row) => [staffA.id, staffB.id].includes(row.id)).map((row) => [row.name, row.playerId]));
      assert.deepEqual(links, side === "a" ? { "Vadītājs A": a, "Vadītājs B": null } : { "Vadītājs A": null, "Vadītājs B": a });
    });
  }
});

describe("player merge: open protocol proposals", () => {
  test("a disagreement about a protocol naming B names A: rows, kept rows and candidates; a second line-up row of A is dropped", async () => {
    const { a, b } = await pair();
    const [source] = await db.insert(schema.sources).values({ entryId: data.entries.first, type: "lff", isEnabled: false, ...at }).returning();
    const lineupRow = (playerId: number, number: number) => ({ side: "home", playerId, number, isStarter: true, isCaptain: false, isGoalkeeper: false });
    const event = (playerId: number | null) => ({ kind: "goal", side: "home", playerId, playerName: null, secondPlayerId: null, secondPlayerName: null, minute: 5, addedMinutes: null, second: null, sequence: 1 });
    const value = {
      rows: { events: [event(b)], lineups: [lineupRow(a, 7), lineupRow(b, 8)], staff: [], referees: [] },
      deferred: [{ rowKind: "event", row: { ...event(b), side: null } }],
      questions: [{ kind: "unknown_person", occurrence: { rowKind: "event" }, content: {}, deferred: null, candidates: [{ id: b, name: "B" }, { id: a, name: "A" }], pending: [] }],
    };
    const [proposal] = await db.insert(schema.syncProposals).values({
      sourceId: source.id, gameId: data.games.derby, kind: "sources_disagree", subjectKey: `game:${data.games.derby}|protocol`, message: "?",
      beforeJson: JSON.stringify({ version: null, rows: { events: [event(b)], lineups: [], staff: [], referees: [] } }),
      afterJson: JSON.stringify({ value, values: [{ sourceId: source.id, value }] }), lastSeenAt: 1, ...at,
    }).returning();
    const plan = await planOf(a, b);
    assert.equal(plan.protocolProposals, 1);
    assert.ok("ok" in await merge(a, b, plan));
    const [row] = await db.select().from(schema.syncProposals).where(eq(schema.syncProposals.id, proposal.id));
    assert.equal(row.status, "open");
    const after = JSON.parse(row.afterJson!);
    for (const entry of [after.value, after.values[0].value]) {
      assert.deepEqual(entry.rows.lineups.map((line: { playerId: number; number: number }) => [line.playerId, line.number]), [[a, 7]]);
      assert.deepEqual(entry.rows.events.map((line: { playerId: number }) => line.playerId), [a]);
      assert.equal(entry.deferred[0].row.playerId, a);
      assert.deepEqual(entry.questions[0].candidates.map((candidate: { id: number }) => candidate.id), [a]);
    }
    assert.deepEqual(JSON.parse(row.beforeJson!).rows.events.map((line: { playerId: number }) => line.playerId), [a]);
  });
});

describe("player merge: card fields, notes and warnings", () => {
  test("fields picked from B are the admin's own update of A; A's old name becomes the variant", async () => {
    const { a, b } = await pair(
      { name: "Rihards Pirmais", birthdate: "2011-01-01", adminNote: `${"Viola"}; datums aptuvens` },
      { name: "Rihards Pirmais Otrais", birthdate: "2011-02-03", photoId: data.photos.shared, number: 11 },
    );
    const plan = await planOf(a, b);
    assert.deepEqual(plan.fields, ["name", "birthdate", "photoId", "number"]);
    assert.deepEqual(plan.warnings, [], "A's date is approximate: different dates are no sign of two people");
    const from = await lastAuditId();
    assert.ok("ok" in await merge(a, b, plan, { "field:name": "b", "field:birthdate": "b", "field:photoId": "b", "field:number": "a" }));
    const row = await playerRow(a);
    assert.deepEqual([row.name, row.birthdate, row.photoId, row.number, row.adminNote], ["Rihards Pirmais Otrais", "2011-02-03", data.photos.shared, null, "Viola"],
      "B's exact date stays: the approximate marker goes");
    const journal = await journalSince(from);
    const cardUpdate = journal.find((entry) => entry.table === "players" && entry.action === "update")!;
    assert.equal(cardUpdate.after?.merge, undefined);
    assert.deepEqual(Object.keys(cardUpdate.after!).sort(), ["admin_note", "birthdate", "name", "photo_id"]);
    const variants = await db.select().from(schema.playerAliases).where(eq(schema.playerAliases.ownerId, a));
    assert.deepEqual(variants.map((alias) => alias.value), ["Rihards Pirmais"]);
  });

  test("default birthdate: B's exact one when A's is approximate; the note loses the marker", async () => {
    const { a, b } = await pair({ birthdate: "2011-01-01", adminNote: "datums aptuvens" }, { birthdate: "2011-04-04" });
    const plan = await planOf(a, b);
    assert.equal(plan.defaults.birthdate, "b");
    assert.ok("ok" in await merge(a, b, plan));
    const row = await playerRow(a);
    assert.deepEqual([row.birthdate, row.adminNote], ["2011-04-04", null]);
  });

  test("variants: only those that really move are counted; a repeated name is deleted", async () => {
    const { a, b } = await pair({ name: "Toms Atkārtots" });
    await db.insert(schema.playerAliases).values([
      { ownerId: a, kind: "name", sourceType: null, value: "T. Atkārtots", ...at },
      { ownerId: b, kind: "name", sourceType: null, value: "Atkārtots Toms", ...at },
      { ownerId: b, kind: "name", sourceType: null, value: "T. Atkārtots", ...at },
      { ownerId: b, kind: "external_id", sourceType: "lff", value: "883333", ...at },
    ]);
    const plan = await planOf(a, b);
    assert.equal(plan.moves.find((move) => move.table === "player_aliases")?.count, 1);
    assert.ok("ok" in await merge(a, b, plan));
    assert.deepEqual((await db.select().from(schema.playerAliases).where(eq(schema.playerAliases.ownerId, a))).map((alias) => alias.value).sort(), ["883333", "T. Atkārtots"]);
  });

  test("a goal by A assisted by B becomes A's own: left as it is, with a warning", async () => {
    const { a, b } = await pair();
    const [goal] = await db.insert(schema.gameEvents).values({ gameId: data.games.derby, kind: "goal", side: "home", playerId: a, secondPlayerId: b, ...at }).returning();
    const plan = await planOf(a, b);
    assert.equal(plan.warnings.length, 1);
    assert.match(plan.warnings[0], /^Notikumos \(1\)/);
    assert.ok("ok" in await merge(a, b, plan, { confirmed: "on" }));
    const [row] = await db.select().from(schema.gameEvents).where(eq(schema.gameEvents.id, goal.id));
    assert.deepEqual([row.playerId, row.secondPlayerId], [a, a]);
  });

  test("two numbers of one source are a warning", async () => {
    const { a, b } = await pair();
    await db.insert(schema.playerAliases).values([
      { ownerId: a, kind: "external_id", sourceType: "lff", value: "881111", ...at },
      { ownerId: b, kind: "external_id", sourceType: "lff", value: "882222", ...at },
    ]);
    const plan = await planOf(a, b);
    assert.deepEqual(plan.warnings, ["Divi dažādi viena avota (lff) numuri: 881111 un 882222."]);
    assert.ok("ok" in await merge(a, b, plan, { confirmed: "on" }));
    assert.deepEqual((await db.select().from(schema.playerAliases).where(eq(schema.playerAliases.ownerId, a))).map((alias) => alias.value).sort(), ["881111", "882222"]);
  });

  test("two namesakes in one entry are two people until the admin says otherwise; nothing proposes the merge itself", async () => {
    const { a, b } = await pair({ name: "Jānis Izdomāts", birthdate: "2011-03-03" }, { birthdate: "2011-09-09" });
    await db.insert(schema.entryRosters).values([{ entryId: data.entries.first, playerId: a, ...at }, { entryId: data.entries.first, playerId: b, ...at }]);
    const plan = await planOf(a, b);
    assert.equal(plan.warnings.length, 2);
    assert.match(plan.warnings[0], /^Dažādi dzimšanas datumi \(03\.03\.2011\. un 09\.09\.2011\.\)/);
    assert.match(plan.warnings[1], /^Abi vienā pieteikumā/);
    const choice = { [`conflict:${plan.conflicts[0].key}`]: "a" };
    const from = await lastAuditId();
    const refused = await merge(a, b, plan, choice);
    assert.ok("error" in refused && /Tas ir viens cilvēks/.test(refused.error));
    assert.equal(await lastAuditId(), from, "nothing written");
    assert.ok("ok" in await merge(a, b, plan, { ...choice, confirmed: "on" }));
    assert.equal(await playerRow(b), undefined);
  });
});

describe("mergedNoteOf", () => {
  const kept = { adminNote: "vecākais" };
  const merged = { id: 42, adminNote: "no Viola; datums aptuvens" };
  test("both (default): B's note appended; the approximate marker follows the date that stays", () => {
    assert.equal(mergedNoteOf(kept, merged, "both", false), "vecākais\nApvienots ar #42: no Viola");
    assert.equal(mergedNoteOf(kept, merged, "both", true), "vecākais\nApvienots ar #42: no Viola; datums aptuvens");
    assert.equal(mergedNoteOf({ adminNote: null }, { id: 42, adminNote: null }, "both", true), "datums aptuvens");
    assert.equal(mergedNoteOf({ adminNote: "x" }, { id: 42, adminNote: "x" }, "both", false), "x", "the same note is not repeated");
  });
  test("one of the two", () => {
    assert.equal(mergedNoteOf(kept, merged, "a", false), "vecākais");
    assert.equal(mergedNoteOf(kept, merged, "b", false), "no Viola");
    assert.equal(mergedNoteOf({ adminNote: "Datums  aptuvens" }, merged, "a", false), null);
  });
  test("the marker is found as the matcher folds it: case, diacritics, spaces, lines", () => {
    assert.equal(mergedNoteOf({ adminNote: "Dātums   ĀPTUVENS\nno skolas" }, { id: 42, adminNote: null }, "a", false), "no skolas");
    assert.equal(mergedNoteOf({ adminNote: "tēvs: datums\taptuvens, māte zina" }, { id: 42, adminNote: null }, "a", false), "tēvs: māte zina");
    assert.equal(mergedNoteOf({ adminNote: null }, { id: 8, adminNote: "datums aptuvens" }, "both", false), null, "no empty \"Apvienots ar\" line");
  });
});

describe("player merge: the merged profile's address", () => {
  test("leads to the player who stayed, through later merges, and nowhere when that one is hidden", async () => {
    const { a, b } = await pair();
    assert.equal(await loadMergedPlayerId(b), null);
    assert.ok("ok" in await merge(a, b, await planOf(a, b)));
    assert.equal(await loadMergedPlayerId(b), a);
    const kept = await playerRow(a);
    const c = (await newPlayer({ name: kept.name, birthdate: kept.birthdate })).id;
    assert.ok("ok" in await merge(c, a, await planOf(c, a)));
    assert.equal(await loadMergedPlayerId(b), c);
    assert.equal(await loadMergedPlayerId(a), c);
    await db.update(schema.players).set({ isVisible: false }).where(eq(schema.players.id, c));
    assert.equal(await loadMergedPlayerId(b), null);
  });
});
