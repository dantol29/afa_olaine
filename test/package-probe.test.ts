import assert from "node:assert/strict";
import { test } from "node:test";

import { eq } from "drizzle-orm";
import { SQLiteTable } from "drizzle-orm/sqlite-core";

import { db } from "@/db/client";
import { sports, teams } from "@/db/schema";
import { applySchema } from "./db";

test("the site's client runs schema 1.0.0 with foreign keys on, through the site's own drizzle", async () => {
  // One drizzle for the site and the schema: tables of a second copy would not be instances of the site's class.
  assert.ok(sports instanceof SQLiteTable);
  await applySchema();
  await db.insert(sports).values({ key: "football", name: "Futbols", createdAt: 1 });
  const [football] = await db.select().from(sports).where(eq(sports.key, "football"));
  assert.equal(football.name, "Futbols");
  await assert.rejects(db.insert(teams).values({ sportId: 99, name: "U9", gender: "mixed", createdAt: 1 }), refusedBy(/FOREIGN KEY/));
});

/** drizzle wraps the SQLite refusal; the constraint that refused is named in the cause. */
function refusedBy(pattern: RegExp) {
  return (error: Error & { cause?: Error }) => pattern.test(error.cause?.message ?? error.message);
}
