import { sql } from "drizzle-orm";

import { db } from "@/db/client";
import * as schema from "@/db/schema";
import { SCHEMA_STATEMENTS, SCHEMA_VERSION } from "@olaine/database/schema-sql";

// Each test file runs in its own process with a fresh in-memory database (see test/setup.ts).
export { db };

/** Creates schema 1.0.0 in the in-memory database exactly as a new installation does: the package's own statements. */
export async function applySchema(database: typeof db = db): Promise<void> {
  for (const statement of SCHEMA_STATEMENTS) await database.run(sql.raw(statement));
  await database.run(sql.raw(`PRAGMA user_version = ${SCHEMA_VERSION}`));
}

const CREATED_AT = Date.UTC(2026, 0, 1);

/** The person behind the admin writes of tests: the journal takes only a real admin_users row. */
export const TEST_ADMIN_ID = 900;

export async function insertTestAdmin(database: typeof db = db): Promise<void> {
  await database.insert(schema.adminUsers).values({
    id: TEST_ADMIN_ID, login: "test-admin", displayName: "Testa administrators", passwordHash: "unusable", role: "admin",
    mustChangePassword: false, createdAt: CREATED_AT,
  }).onConflictDoNothing();
}

/** The football sport row ('football'), created on first use. */
export async function ensureSport(key: "football" | "futsal" = "football") {
  const [existing] = await db.select().from(schema.sports).where(sql`${schema.sports.key} = ${key}`);
  if (existing) return existing;
  const [sport] = await db.insert(schema.sports)
    .values({ key, name: key === "football" ? "Futbols" : "Futzāls", createdAt: CREATED_AT })
    .returning();
  return sport;
}

export async function insertVenue(values: Partial<typeof schema.venues.$inferInsert> = {}) {
  const [venue] = await db.insert(schema.venues)
    .values({ name: "Olaines pilsētas stadions", createdAt: CREATED_AT, ...values })
    .returning();
  return venue;
}

export async function insertTeam(values: Partial<typeof schema.teams.$inferInsert> = {}) {
  const sportId = values.sportId ?? (await ensureSport()).id;
  const [team] = await db.insert(schema.teams)
    .values({ name: "U11", gender: "male", createdAt: CREATED_AT, ...values, sportId })
    .returning();
  return team;
}

/** An event at a venue (created when not given); no team ids means a club-wide event. */
export async function insertEvent(values: Partial<typeof schema.events.$inferInsert> = {}, teamIds: number[] = []) {
  const venueId = values.venueId ?? (await insertVenue({ name: `Vieta ${Math.random()}` })).id;
  const [event] = await db.insert(schema.events)
    .values({
      title: "Kluba sapulce",
      date: "2026-10-14",
      startTime: "18:00",
      endTime: "19:00",
      createdAt: CREATED_AT,
      ...values,
      venueId,
    })
    .returning();
  if (teamIds.length > 0) {
    await db.insert(schema.eventTeams).values(teamIds.map((teamId) => ({ eventId: event.id, teamId })));
  }
  return event;
}
