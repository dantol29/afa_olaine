import assert from "node:assert/strict";
import { before, describe, test } from "node:test";

import * as schema from "@/db/schema";
import { lastSetterOf, loadRecordHistory } from "@/lib/admin-record-history";
import { gameOfJournalRow, JOURNAL_PAGE_SIZE, loadJournal, parseJournalFilters, type JournalFilters } from "@/lib/admin-journal";
import { headline } from "@/lib/journal-words/describe";
import { loadJournalEntries } from "@/lib/journal-words/lookup";
import { withWrite } from "@/lib/write/audit-write";

import { applySchema, db, TEST_ADMIN_ID, insertTestAdmin } from "../../test/db";
import { type Dataset, insertDataset } from "../../test/dataset";

// The journal screen's reading: newest first, each filter on its own and together, a day counted whole in Riga, the
// connection named on a row of the background, and pages that continue after the last row shown.

let data: Dataset;
let lffSource: number;
let violaSource: number;

const NONE: JournalFilters = { table: null, recordKey: null, who: null, from: null, to: null, beforeId: null };
const ids = async (filters: Partial<JournalFilters>) => (await loadJournal({ ...NONE, ...filters })).rows.map((row) => row.id);

async function logRow(values: Partial<typeof schema.auditLog.$inferInsert>) {
  const [row] = await db.insert(schema.auditLog).values({
    createdAt: Date.UTC(2026, 4, 10, 12), actor: "admin", tableName: "games", recordKey: "1", action: "update", ...values,
    actorUserId: (values.actor ?? "admin") === "admin" ? TEST_ADMIN_ID : null,
  }).returning();
  return row.id;
}

before(async () => {
  await applySchema();
  await insertTestAdmin();
  data = await insertDataset(db);
  const created = await db.insert(schema.sources).values([
    { entryId: data.entries.first, type: "lff", isEnabled: true, createdAt: 1 },
    { entryId: data.entries.second, type: "viola", isEnabled: true, createdAt: 1 },
  ]).returning();
  lffSource = created[0].id;
  violaSource = created[1].id;
});

describe("filters", () => {
  test("table, record, who and period each narrow the list, newest first", async () => {
    const gameAdmin = await logRow({ tableName: "games", recordKey: "7", actor: "admin", createdAt: Date.UTC(2026, 4, 10, 9) });
    const gameLff = await logRow({ tableName: "games", recordKey: "7", actor: "sync", actorSourceId: lffSource, createdAt: Date.UTC(2026, 4, 11, 9) });
    const venueViola = await logRow({ tableName: "venues", recordKey: "2", actor: "sync", actorSourceId: violaSource, createdAt: Date.UTC(2026, 4, 12, 9) });
    const teamSystem = await logRow({ tableName: "teams", recordKey: "3", actor: "system", createdAt: Date.UTC(2026, 4, 13, 9) });
    const all = [gameAdmin, gameLff, venueViola, teamSystem];

    const everything = await ids({});
    assert.deepEqual(everything.filter((id) => all.includes(id)), [teamSystem, venueViola, gameLff, gameAdmin], "newest first");

    assert.deepEqual(await ids({ table: "venues" }), [venueViola], "table");
    assert.deepEqual(await ids({ table: "games", recordKey: "7" }), [gameLff, gameAdmin], "table and record");
    assert.deepEqual(await ids({ recordKey: "3" }), [teamSystem], "record alone");
    assert.deepEqual(await ids({ who: { actor: "admin", sourceId: null } }), [gameAdmin], "admin");
    assert.deepEqual(await ids({ who: { actor: "sync", sourceId: null } }), [venueViola, gameLff], "the background, every connection");
    assert.deepEqual(await ids({ who: { actor: "sync", sourceId: lffSource } }), [gameLff], "one connection");
    assert.deepEqual(await ids({ who: { actor: "system", sourceId: null } }), [teamSystem], "system");
    assert.deepEqual(await ids({ from: "2026-05-11", to: "2026-05-12" }), [venueViola, gameLff], "period, both days whole");
    assert.deepEqual(await ids({ from: "2026-05-12" }), [teamSystem, venueViola], "from only");
    assert.deepEqual(await ids({ to: "2026-05-10" }), [gameAdmin], "to only");
    assert.deepEqual(await ids({ table: "games", who: { actor: "sync", sourceId: null }, from: "2026-05-10", to: "2026-05-11" }), [gameLff], "together");
  });

  test("a day runs from midnight to midnight in Riga, not in UTC", async () => {
    // 2026-07-01 00:30 in Riga (UTC+3 in summer) is still 2026-06-30 21:30 UTC.
    const justAfterMidnight = await logRow({ recordKey: "riga", createdAt: Date.UTC(2026, 5, 30, 21, 30) });
    assert.deepEqual(await ids({ recordKey: "riga", from: "2026-07-01", to: "2026-07-01" }), [justAfterMidnight]);
    assert.deepEqual(await ids({ recordKey: "riga", to: "2026-06-30" }), []);
  });

  test("rows carry the connection of the background and the changed fields", async () => {
    await withWrite({ actor: "sync", sourceId: lffSource, userId: null, afterCommit: () => {} }, (writer) => writer.update(schema.games, { id: data.games.derby }, { startTime: "12:30" }));
    const [row] = (await loadJournal({ ...NONE, table: "games", recordKey: String(data.games.derby) })).rows;
    assert.equal(row.actor, "sync");
    assert.equal(row.connection, "LFF · AFA Olaine");
    assert.deepEqual([row.before, row.after], [{ start_time: "10:00" }, { start_time: "12:30" }]);
  });
});

describe("the history of a card in words", () => {
  test("its rows carry their own keys, and the card's own name is not repeated in a headline", async () => {
    await withWrite({ actor: "admin", userId: TEST_ADMIN_ID, afterCommit: () => {} }, (writer) => writer.update(schema.games, { id: data.games.homeWin }, { startTime: "11:30" }));
    const rows = await loadRecordHistory(schema.games, data.games.homeWin);
    assert.equal(rows[0].recordKey, String(data.games.homeWin));
    const [own] = await loadJournalEntries(rows, { card: { table: "games", key: String(data.games.homeWin) } });
    const [elsewhere] = await loadJournalEntries(rows);
    assert.match(headline(elsewhere), /AFA Olaine — FK Paraugciems/);
    assert.doesNotMatch(headline(own), /Paraugciems/);
  });
});

describe("address and pages", () => {
  test("filters come from the address; anything unknown means all", () => {
    assert.deepEqual(parseJournalFilters({ tabula: "games", ieraksts: " 12 ", kas: "sync:3", no: "2026-05-01", lidz: "2026-05-31", pirms: "900" }), {
      table: "games", recordKey: "12", who: { actor: "sync", sourceId: 3 }, from: "2026-05-01", to: "2026-05-31", beforeId: 900,
    });
    assert.deepEqual(parseJournalFilters({ tabula: "games; drop", kas: "root", no: "2026-02-30", lidz: "x", pirms: "-4" }), NONE);
    assert.deepEqual(parseJournalFilters({ tabula: ["games", "venues"], kas: ["admin", "system"] }), { ...NONE, table: "games", who: { actor: "admin", sourceId: null } }, "a repeated parameter takes its first value");
    assert.deepEqual(parseJournalFilters({ kas: "sync" }).who, { actor: "sync", sourceId: null });
    assert.equal(parseJournalFilters({ ieraksts: "12" }).recordKey, null, "a record number without a table is not a filter");
  });

  test("a page holds JOURNAL_PAGE_SIZE rows and 'rādīt vēl' continues after the last one", async () => {
    const mark = await logRow({ tableName: "paging", recordKey: "0" });
    for (let index = 1; index <= JOURNAL_PAGE_SIZE + 5; index++) await logRow({ tableName: "paging", recordKey: String(index) });
    const first = await loadJournal({ ...NONE, table: "paging" });
    assert.equal(first.rows.length, JOURNAL_PAGE_SIZE);
    assert.equal(first.hasMore, true);
    const second = await loadJournal({ ...NONE, table: "paging", beforeId: first.rows[first.rows.length - 1].id });
    assert.equal(second.rows.length, 6);
    assert.equal(second.hasMore, false);
    assert.equal(second.rows[second.rows.length - 1].id, mark);
  });
});

describe("unchanged fields", () => {
  test("the last setter of a field is a row that changed it, not one that only carried it", async () => {
    await db.insert(schema.auditLog).values([
      { createdAt: 1, actor: "admin", actorUserId: TEST_ADMIN_ID, tableName: "team_rosters", recordKey: "900", action: "create", afterJson: JSON.stringify({ team_id: 4, number: 1 }) },
      { createdAt: 2, actor: "sync", tableName: "team_rosters", recordKey: "900", action: "update", beforeJson: JSON.stringify({ number: 1, team_id: 4 }), afterJson: JSON.stringify({ number: 2, team_id: 4 }) },
    ]);
    assert.equal(await lastSetterOf(schema.teamRosters, 900, "team_id"), "admin");
    assert.equal(await lastSetterOf(schema.teamRosters, 900, "number"), "sync");
  });
});

describe("rows of a merge", () => {
  test("are not the last setter of a field: the setter before the merge still counts", async () => {
    await db.insert(schema.auditLog).values([
      { createdAt: 1, actor: "sync", tableName: "opponents", recordKey: "901", action: "update", beforeJson: JSON.stringify({ logo_photo_id: null }), afterJson: JSON.stringify({ logo_photo_id: 5 }) },
      { createdAt: 2, actor: "admin", actorUserId: TEST_ADMIN_ID, tableName: "opponents", recordKey: "901", action: "update", beforeJson: JSON.stringify({ logo_photo_id: 5 }), afterJson: JSON.stringify({ logo_photo_id: 6, merge: 902 }) },
    ]);
    assert.equal(await lastSetterOf(schema.opponents, 901, "logo_photo_id"), "sync");
  });
});

test("the game of a journal row: the game itself or a part of it, none for a deleted record or another table", () => {
  const row = (table: string, recordKey: string, action: string, after: Record<string, unknown> | null = null, before: Record<string, unknown> | null = null) =>
    ({ table, recordKey, action, after, before }) as never;
  assert.equal(gameOfJournalRow(row("games", "12", "update")), 12);
  assert.equal(gameOfJournalRow(row("game_events", "900", "create", { game_id: 12 })), 12);
  assert.equal(gameOfJournalRow(row("game_events", "900", "delete", null, { game_id: 12 })), null);
  assert.equal(gameOfJournalRow(row("players", "5", "update", { game_id: 12 })), null);
});
