import assert from "node:assert/strict";
import { before, describe, test } from "node:test";

import { eq } from "drizzle-orm";

import * as schema from "@/db/schema";
import { withWrite } from "@/lib/write/audit-write";
import { BasisChangedError, readLastAuditId } from "@/lib/write/write-basis";
import { applySchema, db, TEST_ADMIN_ID, insertTestAdmin } from "../../../test/db";
import { type Dataset, insertDataset } from "../../../test/dataset";

// The sync decides on what it read and writes later. In between the admin may edit the game or one of its parts,
// or turn the connection off; the write transaction must notice it and write nothing.

const NOW = Date.UTC(2026, 5, 1, 12);
const noReset = () => {};
const admin = { actor: "admin", userId: TEST_ADMIN_ID, afterCommit: noReset } as const;

let data: Dataset;
let sourceId: number;

before(async () => {
  await applySchema();
  await insertTestAdmin();
  data = await insertDataset(db);
  [{ id: sourceId }] = await db.insert(schema.sources)
    .values({ entryId: data.entries.first, type: "lff", isEnabled: true, createdAt: NOW })
    .returning({ id: schema.sources.id });
});

async function derby() {
  const [game] = await db.select().from(schema.games).where(eq(schema.games.id, data.games.derby));
  return game;
}

/** What the sync remembers when it decides: the field it saw and the last log row of the game. */
async function decide() {
  const game = await derby();
  return {
    table: schema.games,
    key: { id: game.id },
    values: { startTime: game.startTime },
    lastAuditId: await readLastAuditId(db, schema.games, { id: game.id }),
    sourceId,
  };
}

function syncWrite(basis: Awaited<ReturnType<typeof decide>>, startTime: string) {
  return withWrite({ actor: "sync", sourceId, userId: null, afterCommit: noReset }, async (writer) => {
    await writer.checkBasis(basis);
    await writer.update(schema.games, { id: data.games.derby }, { startTime });
  });
}

async function refusal(write: Promise<unknown>): Promise<string[]> {
  try {
    await write;
  } catch (error) {
    assert.ok(error instanceof BasisChangedError, String(error));
    return error.mismatches.map((mismatch) => mismatch.kind);
  }
  assert.fail("the write was not refused");
}

describe("basis of a write", () => {
  test("an unchanged basis lets the write through", async () => {
    await syncWrite(await decide(), "10:30");
    assert.equal((await derby()).startTime, "10:30");
  });

  test("an admin edit of the field in between: refused, the manual value stays", async () => {
    const basis = await decide();
    await withWrite(admin, (writer) => writer.update(schema.games, { id: data.games.derby }, { startTime: "09:00" }));
    assert.deepEqual(await refusal(syncWrite(basis, "11:00")), ["value", "audit"]);
    assert.equal((await derby()).startTime, "09:00");
  });

  test("an edit of a game part counts as a newer log row of the game", async () => {
    const [lineup] = await db.insert(schema.gameLineups)
      .values({ gameId: data.games.derby, side: "home", playerId: data.players.goalkeeper, createdAt: NOW })
      .returning();
    const basis = await decide();
    await withWrite(admin, (writer) => writer.update(schema.gameLineups, { id: lineup.id }, { number: 12 }));
    assert.deepEqual(await refusal(syncWrite(basis, "11:00")), ["audit"]);
  });

  test("a connection turned off in between: refused", async () => {
    const basis = await decide();
    await withWrite(admin, (writer) => writer.update(schema.sources, { id: sourceId }, { isEnabled: false }));
    assert.deepEqual(await refusal(syncWrite(basis, "11:00")), ["source-disabled"]);
    await withWrite(admin, (writer) => writer.update(schema.sources, { id: sourceId }, { isEnabled: true }));
  });

  test("a deleted row: refused", async () => {
    const basis = { ...(await decide()), key: { id: 999_999 }, values: {}, lastAuditId: undefined };
    assert.deepEqual(await refusal(withWrite(admin, (writer) => writer.checkBasis(basis))), ["missing"]);
  });

  test("the refusal rolls back what the write had already done", async () => {
    const basis = await decide();
    await withWrite(admin, (writer) => writer.update(schema.games, { id: data.games.derby }, { round: "7. kārta" }));
    const logRows = (await db.select().from(schema.auditLog)).length;
    await refusal(withWrite({ actor: "sync", sourceId, userId: null, afterCommit: noReset }, async (writer) => {
      await writer.insert(schema.venues, { name: "Pagaidu halle", createdAt: NOW });
      await writer.checkBasis(basis);
    }));
    assert.equal((await db.select().from(schema.venues).where(eq(schema.venues.name, "Pagaidu halle"))).length, 0);
    assert.equal((await db.select().from(schema.auditLog)).length, logRows);
  });
});
