import assert from "node:assert/strict";
import { before, describe, test } from "node:test";

import { eq } from "drizzle-orm";

import * as schema from "@/db/schema";
import { loadRecordHistory } from "@/lib/admin-record-history";
import { withWrite } from "@/lib/write/audit-write";

import { applySchema, db, TEST_ADMIN_ID, insertTestAdmin } from "../../test/db";
import { type Dataset, insertDataset } from "../../test/dataset";

// The Vēsture tab finds the rows that belong to a record without being deleted with it: a player's and a team's roster
// rows, an entry's roster, connections and their links. A row whose update changed only its number still names its
// owners, so it shows too.

const admin = { actor: "admin", userId: TEST_ADMIN_ID, afterCommit: () => {} } as const;
const AT = Date.UTC(2026, 0, 1);

let data: Dataset;

before(async () => {
  await applySchema();
  await insertTestAdmin();
  data = await insertDataset(db);
});

const summary = (rows: Awaited<ReturnType<typeof loadRecordHistory>>) => rows.map((row) => `${row.table} ${row.action}`);

describe("roster rows of teams", () => {
  test("add, change of the number and removal show in the player's and the team's history, and in nobody else's", async () => {
    const [player] = await db.insert(schema.players).values({ name: "Jānis Vēsturnieks", birthdate: "2012-01-01", status: "active", isVisible: true, createdAt: AT }).returning();
    const row = await withWrite(admin, (writer) => writer.insert(schema.teamRosters, {
      playerId: player.id, teamId: data.teams.footballU15, seasonId: data.seasons.football, number: 5, createdAt: AT,
    }));
    await withWrite(admin, (writer) => writer.update(schema.teamRosters, { id: row.id }, { number: 6 }));
    await withWrite(admin, (writer) => writer.remove(schema.teamRosters, { id: row.id }));

    const expected = ["team_rosters delete", "team_rosters update", "team_rosters create"];
    const playerHistory = await loadRecordHistory(schema.players, player.id);
    assert.deepEqual(summary(playerHistory), expected);
    assert.deepEqual(playerHistory[1].after, { number: 6, player_id: player.id, team_id: data.teams.footballU15 }, "the update names its player and team");

    const teamRows = (await loadRecordHistory(schema.teams, data.teams.footballU15)).filter((entry) => entry.table === "team_rosters");
    assert.deepEqual(summary(teamRows), expected);

    assert.deepEqual(summary(await loadRecordHistory(schema.teams, data.teams.main)).filter((line) => line.startsWith("team_rosters")), []);
    assert.deepEqual(await loadRecordHistory(schema.players, data.players.senior), []);
  });
});

describe("entries", () => {
  test("a roster row, a connection and its link show in the entry's history, also when only a number or a link changed", async () => {
    const [player] = await db.insert(schema.players).values({ name: "Pēteris Pieteikumnieks", birthdate: "2012-02-02", status: "active", isVisible: true, createdAt: AT }).returning();
    const rosterRow = await withWrite(admin, (writer) => writer.insert(schema.entryRosters, { entryId: data.entries.second, playerId: player.id, number: 3, createdAt: AT }));
    await withWrite(admin, (writer) => writer.update(schema.entryRosters, { id: rosterRow.id }, { number: 13 }));
    const source = await withWrite(admin, (writer) => writer.insert(schema.sources, { entryId: data.entries.second, type: "lff", isEnabled: false, createdAt: AT }));
    await withWrite(admin, (writer) => writer.update(schema.sources, { id: source.id }, { isEnabled: true }));
    const link = await withWrite(admin, (writer) => writer.insert(schema.sourceLinks, { sourceId: source.id, name: "team", url: "https://example.com/a", createdAt: AT }));
    await withWrite(admin, (writer) => writer.update(schema.sourceLinks, { id: link.id }, { url: "https://example.com/b" }));
    await withWrite(admin, (writer) => writer.remove(schema.sources, { id: source.id }));

    const history = summary(await loadRecordHistory(schema.entries, data.entries.second));
    for (const line of [
      "entry_rosters create", "entry_rosters update", "sources create", "sources update", "sources delete",
      "source_links create", "source_links update", "source_links delete",
    ]) assert.ok(history.includes(line), `${line} is missing from ${history.join(", ")}`);

    const other = summary(await loadRecordHistory(schema.entries, data.entries.first));
    assert.ok(!other.some((line) => line.startsWith("source") || line.startsWith("entry_rosters")), "the other entry shows none of it");
  });
});

describe("the journal keeps the owner of a part in an update", () => {
  test("a position of a person names its person", async () => {
    const [position] = await db.select().from(schema.staffPositions).where(eq(schema.staffPositions.staffId, data.staff.coach));
    await withWrite(admin, (writer) => writer.update(schema.staffPositions, { id: position.id }, { teamId: data.teams.main }));
    const rows = await loadRecordHistory(schema.staff, data.staff.coach);
    assert.ok(rows.some((row) => row.table === "staff_positions" && row.action === "update" && row.after?.staff_id === data.staff.coach));
  });
});
