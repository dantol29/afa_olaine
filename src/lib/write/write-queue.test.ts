import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, before, describe, test } from "node:test";

import { createDatabase } from "@olaine/database/client";
import { sql } from "drizzle-orm";

import { adminLoginLimits, auditLog, venues } from "@/db/schema";
import { withWrite } from "@/lib/write/audit-write";
import { serviceWriter, withServiceWrite } from "@/lib/write/service-write";
import { isBusyError, NestedWriteError } from "@/lib/write/write-queue";
import { applySchema, db as memoryDatabase, TEST_ADMIN_ID, insertTestAdmin } from "../../../test/db";

// Two writers in one process on a real file (the in-memory test database cannot show the problem): without the
// queue the second write transaction fails at once with SQLITE_BUSY; with it the writers take turns.

type Database = typeof memoryDatabase;
const CREATED_AT = Date.UTC(2026, 0, 1);
const LIMIT_RESET_AT = Date.UTC(2026, 0, 2);
const noReset = () => {};
const admin = { actor: "admin", userId: TEST_ADMIN_ID, afterCommit: noReset } as const;

let directory: string;
const databases: Database[] = [];

function openDatabase(file = "queue.db"): Database {
  const database = createDatabase({ url: `file:${path.join(directory, file)}` }) as Database;
  databases.push(database);
  return database;
}

function deferred() {
  let release!: () => void;
  const promise = new Promise<void>((resolve) => (release = resolve));
  return { promise, release };
}

const tick = () => new Promise((resolve) => setTimeout(resolve, 40));

async function venueNames(database: Database) {
  return (await database.select().from(venues)).map((venue) => venue.name).sort();
}

before(async () => {
  directory = mkdtempSync(path.join(tmpdir(), "write-queue-"));
  const database = openDatabase();
  await applySchema(database);
  await insertTestAdmin(database);
});

after(() => rmSync(directory, { recursive: true, force: true }));

describe("write queue", () => {
  test("baseline: two concurrent write transactions of one client fail with SQLITE_BUSY without the queue", async () => {
    const database = openDatabase();
    const gate = deferred();
    const holder = database.transaction(async (tx) => {
      await tx.run(sql`INSERT INTO venues (name, created_at) VALUES ('Baseline holder', ${CREATED_AT})`);
      await gate.promise;
    });
    await tick();
    const loser = await database.transaction(async (tx) => {
      await tx.run(sql`INSERT INTO venues (name, created_at) VALUES ('Baseline loser', ${CREATED_AT})`);
    }).catch((error: unknown) => error);
    assert.ok(isBusyError(loser), "the second transaction is refused at once");
    gate.release();
    await holder;
    assert.deepEqual(await venueNames(database), ["Baseline holder"], "the holder's commit survived");
  });

  test("a write waits for the open write of the same client, then both commit", async () => {
    const database = openDatabase();
    const gate = deferred();
    const order: string[] = [];
    const background = withServiceWrite(async (service) => {
      order.push("background begins");
      await service.insert(adminLoginLimits).values({ key: "queued-a", count: 1, resetAt: LIMIT_RESET_AT });
      await gate.promise;
      order.push("background ends");
    }, database);
    await tick();
    const adminWrite = withWrite(admin, async (writer) => {
      order.push("admin begins");
      await writer.insert(venues, { name: "Queued venue", createdAt: CREATED_AT });
    }, database);
    await tick();
    assert.deepEqual(order, ["background begins"], "the admin write has not started");
    gate.release();
    await Promise.all([background, adminWrite]);
    assert.deepEqual(order, ["background begins", "background ends", "admin begins"]);
    assert.ok((await venueNames(database)).includes("Queued venue"));
    assert.equal((await database.select().from(adminLoginLimits)).filter((row) => row.key === "queued-a").length, 1);
    assert.ok((await database.select().from(auditLog)).some((row) => row.tableName === "venues" && row.action === "create"));
  });

  test("many concurrent writers of both kinds all commit, none gets SQLITE_BUSY", async () => {
    const database = openDatabase();
    const before = (await venueNames(database)).length;
    const jobs = Array.from({ length: 20 }, (_, index) => index % 2 === 0
      ? withWrite(admin, (writer) => writer.insert(venues, { name: `Parallel ${index}`, createdAt: CREATED_AT }), database)
      : withServiceWrite((service) => service.insert(adminLoginLimits)
        .values({ key: `parallel-${index}`, count: 1, resetAt: LIMIT_RESET_AT }), database));
    const settled = await Promise.allSettled(jobs);
    assert.deepEqual(settled.filter((result) => result.status === "rejected"), []);
    assert.equal((await venueNames(database)).length - before, 10);
    assert.equal((await database.select().from(adminLoginLimits)).filter((row) => row.key.startsWith("parallel-")).length, 10);
  });

  test("a failed write releases the queue: the writes behind it still run", async () => {
    const database = openDatabase();
    const failing = withServiceWrite(async () => {
      throw new Error("boom");
    }, database);
    const next = withServiceWrite((service) => service.insert(adminLoginLimits)
      .values({ key: "after-failure", count: 1, resetAt: LIMIT_RESET_AT }), database);
    await assert.rejects(failing, /boom/);
    await next;
    assert.ok((await database.select().from(adminLoginLimits)).some((row) => row.key === "after-failure"));
  });

  test("busy errors are recognised by code, extended code and cause", () => {
    assert.ok(isBusyError({ code: "SQLITE_BUSY" }));
    assert.ok(isBusyError({ code: "SQLITE_BUSY_SNAPSHOT" }));
    assert.ok(isBusyError({ rawCode: 517 }));
    assert.ok(isBusyError(new Error("wrapped", { cause: { rawCode: 5 } })));
    assert.ok(!isBusyError({ code: "SQLITE_CONSTRAINT", rawCode: 2067 }));
    assert.ok(!isBusyError(new Error("plain")));
  });

  test("a write inside another write of the same client is refused instead of waiting for itself", async () => {
    const database = openDatabase();
    await assert.rejects(
      withWrite(admin, async () => {
        await withServiceWrite(async () => {}, database);
      }, database),
      NestedWriteError,
    );
    await assert.rejects(
      withServiceWrite(async () => {
        await withWrite(admin, async () => {}, database);
      }, database),
      NestedWriteError,
    );
    await withServiceWrite(async () => {}, database);
  });

  test("the writers are the only way in: a service writer needs an open transaction", () => {
    assert.throws(() => serviceWriter(openDatabase()), /inside a transaction/);
  });

  test("a refused writer of another client gets SQLITE_BUSY, and the lock holder's commit survives that", async () => {
    const holderDatabase = openDatabase();
    const otherDatabase = openDatabase();
    const gate = deferred();
    const holder = withWrite(admin, async (writer) => {
      await writer.insert(venues, { name: "Holder venue", createdAt: CREATED_AT });
      await gate.promise;
    }, holderDatabase);
    await tick();
    const refused = await withServiceWrite(
      (service) => service.insert(adminLoginLimits).values({ key: "refused", count: 1, resetAt: LIMIT_RESET_AT }),
      otherDatabase,
    ).catch((error: unknown) => error);
    assert.ok(isBusyError(refused));
    gate.release();
    await holder;
    assert.ok((await venueNames(otherDatabase)).includes("Holder venue"));
    assert.ok(!(await otherDatabase.select().from(adminLoginLimits)).some((row) => row.key === "refused"));
    await withServiceWrite(
      (service) => service.insert(adminLoginLimits).values({ key: "after-refusal", count: 1, resetAt: LIMIT_RESET_AT }),
      otherDatabase,
    );
    assert.ok((await otherDatabase.select().from(adminLoginLimits)).some((row) => row.key === "after-refusal"),
      "the refused client writes again (its connection is not left poisoned)");
  });
});
