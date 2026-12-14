import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

import { createDatabase } from "@olaine/database/client";

import * as schema from "@/db/schema";
import type { SnapshotSource } from "@/lib/diagnostics/snapshot";
import { withWrite } from "@/lib/write/audit-write";

import { insertDataset, type Dataset } from "./dataset";
import { applySchema } from "./db";
import { insertSyncData, type SyncData } from "./sync-database";

// A real database FILE for the diagnostics tests: the invented dataset and sync data, plus the values the masking has
// to remove (an address in the settings and in their journal rows, a mail error, a login counter). All made up.

export const SETTINGS_EMAIL_FIRST = "first-address@example.test";
export const SETTINGS_EMAIL_NOW = "now-address@example.test";
export const MAIL_ERROR_ADDRESS = "rejected-address@example.test";
export const LOGIN_KEY = "203.0.113.77";
/** Two people who sign in. The second one's login is what the masking would give the first. */
export const ADMIN_MARKERS = [
  { login: "marker-first-login", displayName: "Marker Pirmais Vārds", email: "marker-first@example.test", passwordHash: "scrypt$marker-first-hash", role: "owner" },
  { login: "user-1", displayName: "Marker Otrais Vārds", email: "marker-second@example.test", passwordHash: "scrypt$marker-second-hash", role: "admin" },
] as const;
const AT = Date.UTC(2026, 0, 1);
const afterCommit = () => {};

export type DiagnosticsFixture = {
  folder: string;
  databaseUrl: string;
  database: SnapshotSource;
  data: Dataset;
  sync: SyncData;
  /** The two people, by their numbers in admin_users. */
  adminIds: number[];
  /** A folder to use as the temporary root of exports. */
  tempRoot: string;
  remove: () => void;
};

export async function createDiagnosticsFixture(): Promise<DiagnosticsFixture> {
  const folder = mkdtempSync(path.join(tmpdir(), "afa-diag-fixture-"));
  const databaseUrl = `file:${path.join(folder, "live.db")}`;
  const database = createDatabase({ url: databaseUrl });
  await applySchema(database);
  const data = await insertDataset(database);
  const sync = await insertSyncData(database, data);

  const people = await database.insert(schema.adminUsers).values(ADMIN_MARKERS.map((person) => ({ ...person, createdAt: AT }))).returning();
  const [first, second] = people.map((person) => person.id);
  // The address goes through the write layer twice, so it is in the journal rows ("was" and "became") as well; one
  // save by each of the two people, whom the journal names by number only.
  await withWrite({ actor: "admin", userId: first, afterCommit }, (writer) => writer.update(schema.siteSettings, { id: 1 }, { email: SETTINGS_EMAIL_FIRST, updatedAt: AT + 1 }), database);
  await withWrite({ actor: "admin", userId: second, afterCommit }, (writer) => writer.update(schema.siteSettings, { id: 1 }, { email: SETTINGS_EMAIL_NOW, phone: "+371 29999999", updatedAt: AT + 2 }), database);
  await database.insert(schema.adminLoginLimits).values({ key: LOGIN_KEY, count: 3, resetAt: AT + 60_000 });
  await database.insert(schema.syncRuns).values({
    status: "error", startedAt: AT, finishedAt: AT + 5_000, errorText: "invented failure", emailStatus: "failed",
    emailError: `550 mailbox ${MAIL_ERROR_ADDRESS} unavailable`, createdAt: AT,
  });

  const tempRoot = path.join(folder, "tmp");
  mkdirSync(tempRoot);
  return {
    folder, databaseUrl, database: database as unknown as SnapshotSource, data, sync, tempRoot, adminIds: [first, second],
    remove: () => { database.$client.close(); rmSync(folder, { recursive: true, force: true }); },
  };
}
