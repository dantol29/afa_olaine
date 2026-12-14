import assert from "node:assert/strict";
import { test } from "node:test";

import { auditLog, sources } from "@/db/schema";
import { loadRunChanges } from "@/lib/admin-run-changes";
import { NO_CHANGES } from "@/lib/admin-sync/run-format";
import { createFileDatabases, START } from "@/lib/sync/run/run-test-support";
import { TEST_ADMIN_ID } from "../../test/db";

test("only the sync's own writes are a run's: not a person's answer, not another connection's", async () => {
  const { main, data } = await createFileDatabases();
  const [source, other] = await main.insert(sources).values([
    { entryId: data.entries.first, type: "lff", isEnabled: true, createdAt: START },
    { entryId: data.entries.first, type: "viola", isEnabled: true, createdAt: START },
  ]).returning();
  const write = { createdAt: START + 1, actor: "sync" as const, actorSourceId: source.id, action: "create" as const };
  await main.insert(auditLog).values([
    { ...write, tableName: "entry_rosters", recordKey: "1" },
    { ...write, tableName: "games", recordKey: "2", actorUserId: TEST_ADMIN_ID },
    { ...write, tableName: "games", recordKey: "3", actorSourceId: other.id },
  ]);
  const found = await loadRunChanges([{ id: 5, sourceId: source.id, startedAt: START, finishedAt: START + 10 }], START + 100, main);
  assert.deepEqual(found, { 5: { ...NO_CHANGES, newInRoster: 1 } });
});
