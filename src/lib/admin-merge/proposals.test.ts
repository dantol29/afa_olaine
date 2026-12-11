import assert from "node:assert/strict";
import { before, describe, test } from "node:test";

import { asc, eq } from "drizzle-orm";

import * as schema from "@/db/schema";
import { removeMergedRecord } from "@/lib/admin-merge/merge-write";
import { openProposalsReferring, outdateProposalsReferring, rewriteAnswers } from "@/lib/admin-merge/proposals";
import { withWrite } from "@/lib/write/audit-write";
import { insertDataset, type Dataset } from "../../../test/dataset";
import { applySchema, db, TEST_ADMIN_ID, insertTestAdmin } from "../../../test/db";

// The shared pieces of a merge on the database: which proposal rows they change and which they leave, and the last
// step refusing while anything still points at the merged record. Every name is invented.

const T0 = Date.UTC(2026, 0, 2);
const NOW = Date.UTC(2026, 5, 1);
const admin = { actor: "admin", userId: TEST_ADMIN_ID, afterCommit: () => {} } as const;
let data: Dataset;
let sourceId: number;
const people = { merged: 0, kept: 0, staffMember: 0 };

type Status = "open" | "applied" | "rejected" | "outdated";
async function proposal(kind: string, subjectKey: string, status: Status, after: unknown, before: unknown = null): Promise<number> {
  const [row] = await db.insert(schema.syncProposals).values({
    sourceId, gameId: null, kind, subjectKey, message: "—", beforeJson: JSON.stringify(before), afterJson: JSON.stringify(after), status,
    lastSeenAt: T0, createdAt: T0,
  }).returning();
  return row.id;
}
const rowOf = async (id: number) => (await db.select().from(schema.syncProposals).where(eq(schema.syncProposals.id, id)))[0];
const answerOf = async (id: number) => JSON.parse((await rowOf(id)).afterJson!).answer.personId;

before(async () => {
  await applySchema();
  await insertTestAdmin();
  data = await insertDataset(db);
  [{ id: sourceId }] = await db.insert(schema.sources).values({ entryId: data.entries.first, type: "lff", isEnabled: true, isScheduled: true, createdAt: T0 }).returning();
  const player = async (name: string) => (await db.insert(schema.players).values({ name, birthdate: "2012-02-02", status: "active", isVisible: true, createdAt: T0 }).returning())[0].id;
  people.merged = await player("Dublis Pirmais");
  people.kept = await player("Paliekošais Otrais");
  [{ id: people.staffMember }] = await db.insert(schema.staff).values({ id: people.merged, name: "Treneris Ar Tādu Pašu Numuru", status: "active", isVisible: true, createdAt: T0 }).returning();
});

describe("rewriteAnswers", () => {
  test("only applied answers about a player that name the merged one; rejected, open, other kinds and staff answers stay", async () => {
    const answer = (personId: number) => ({ content: {}, answer: { personId, side: null } });
    const ids = {
      applied: await proposal("unknown_person", "who:game:1|event|main|home|a|0", "applied", answer(people.merged)),
      side: await proposal("side_unknown", "side:game:1|b|0", "applied", { answer: { personId: people.merged, side: "home" } }),
      roster: await proposal("unknown_person", "who:entry:1|70009", "applied", answer(people.merged)),
      rejected: await proposal("unknown_person", "who:game:1|event|main|home|c|0", "rejected", answer(people.merged)),
      open: await proposal("unknown_person", "who:game:1|event|main|home|d|0", "open", answer(people.merged)),
      otherKind: await proposal("roster_missing", "who:entry:1|70010", "applied", answer(people.merged)),
      staffRow: await proposal("unknown_person", "who:game:1|staff|main|home|e|0", "applied", answer(people.merged)),
      otherPerson: await proposal("unknown_person", "who:game:1|event|main|home|f|0", "applied", answer(people.kept)),
    };
    const before = await rowOf(ids.applied);
    const changed = await withWrite(admin, (writer) => rewriteAnswers(writer, { table: "players", from: people.merged, to: people.kept }));
    assert.equal(changed, 3);
    for (const id of [ids.applied, ids.side, ids.roster]) assert.equal(await answerOf(id), people.kept);
    for (const id of [ids.rejected, ids.open, ids.otherKind, ids.staffRow]) assert.equal(await answerOf(id), people.merged);
    const after = await rowOf(ids.applied);
    assert.deepEqual([after.status, after.resolvedAt, after.lastSeenAt], [before.status, before.resolvedAt, before.lastSeenAt]);
    assert.equal(JSON.parse(after.afterJson!).answer.side, null, "the rest of the answer stays");
    assert.equal(await withWrite(admin, (writer) => rewriteAnswers(writer, { table: "staff", from: people.staffMember, to: people.kept })), 1, "the staff row's answer, by the staff table");
  });
});

describe("outdateProposalsReferring", () => {
  test("closes the open proposals naming the record; rejected and applied ones stay", async () => {
    const venue = (await db.insert(schema.venues).values({ name: "Aizvērtā vieta", createdAt: T0 }).returning())[0].id;
    const observations = { observations: [{ sides: [], venueId: venue }] };
    const open = await proposal("no_time", "newgame:lff|9701", "open", observations);
    const rejected = await proposal("no_venue", "newgame:lff|9702", "rejected", observations);
    const other = await proposal("no_time", "newgame:lff|9703", "open", { observations: [{ sides: [], venueId: data.venues.stadium }] });
    assert.deepEqual(await openProposalsReferring(db, { table: "venues", id: venue }), [open]);
    assert.equal(await withWrite(admin, (writer) => outdateProposalsReferring(writer, { table: "venues", id: venue }, NOW)), 1);
    assert.deepEqual([(await rowOf(open)).status, (await rowOf(open)).resolvedAt], ["outdated", NOW]);
    assert.equal((await rowOf(rejected)).status, "rejected");
    assert.equal((await rowOf(other)).status, "open");
  });
});

describe("removeMergedRecord", () => {
  test("refuses while a cascading variant still points at the merged record: data and journal stay as they were", async () => {
    await db.insert(schema.playerAliases).values({ ownerId: people.merged, kind: "external_id", sourceType: "lff", value: "70777", createdAt: T0 });
    const journalBefore = await db.select().from(schema.auditLog).orderBy(asc(schema.auditLog.id));
    await assert.rejects(withWrite(admin, (writer) => removeMergedRecord(writer, "players", people.merged)), /player_aliases\.player_id/);
    assert.equal((await db.select().from(schema.players).where(eq(schema.players.id, people.merged))).length, 1);
    assert.equal((await db.select().from(schema.playerAliases).where(eq(schema.playerAliases.ownerId, people.merged))).length, 1);
    assert.deepEqual(await db.select().from(schema.auditLog).orderBy(asc(schema.auditLog.id)), journalBefore);
  });

  test("deletes once nothing points at it, with the merge mark", async () => {
    await db.delete(schema.playerAliases).where(eq(schema.playerAliases.ownerId, people.merged));
    await db.delete(schema.staff).where(eq(schema.staff.id, people.staffMember));
    await withWrite(admin, (writer) => removeMergedRecord(writer, "players", people.merged));
    assert.equal((await db.select().from(schema.players).where(eq(schema.players.id, people.merged))).length, 0);
    const [last] = await db.select().from(schema.auditLog).orderBy(asc(schema.auditLog.id)).then((rows) => rows.slice(-1));
    assert.deepEqual([last.tableName, last.action, JSON.parse(last.afterJson!)], ["players", "delete", { merge: people.merged }]);
  });
});
