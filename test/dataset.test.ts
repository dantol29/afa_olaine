import assert from "node:assert/strict";
import { test } from "node:test";

import { and, eq, isNull, sql } from "drizzle-orm";

import * as schema from "@/db/schema";
import { applySchema, db } from "./db";
import { type Dataset, insertDataset } from "./dataset";

let data: Dataset;
test.before(async () => {
  await applySchema();
  data = await insertDataset(db);
});

const CREATED_AT = 1;

test("the dataset leaves no broken references", async () => {
  assert.deepEqual(await db.all(sql.raw("PRAGMA foreign_key_check")), []);
});

test("two of our entries play in one championship and against each other; an entry cannot meet itself", async () => {
  const entries = await db.select().from(schema.entries).where(eq(schema.entries.championshipId, data.championships.league));
  assert.equal(entries.length, 2);
  const [derby] = await db.select().from(schema.games).where(eq(schema.games.id, data.games.derby));
  assert.deepEqual([derby.homeEntryId, derby.awayEntryId], [data.entries.first, data.entries.second]);
  await assert.rejects(db.insert(schema.games).values({ homeEntryId: data.entries.first, awayEntryId: data.entries.first, venueId: data.venues.stadium, date: "2026-07-01", startTime: "10:00", createdAt: CREATED_AT }), refusedBy(/CHECK/));
});

test("teams of one name live in two sports; a second U15 in one sport is refused", async () => {
  const named = await db.select().from(schema.teams).where(eq(schema.teams.name, "U15"));
  assert.deepEqual(named.map((team) => team.sportId).sort(), [data.sports.football, data.sports.futsal].sort());
  await assert.rejects(db.insert(schema.teams).values({ sportId: data.sports.football, name: "U15", gender: "male", createdAt: CREATED_AT }), refusedBy(/UNIQUE/));
});

test("namesakes are two players told apart by birthdate", async () => {
  const namesakes = await db.select().from(schema.players).where(eq(schema.players.name, "Pēteris Paraugs"));
  assert.deepEqual(namesakes.map((player) => player.birthdate).sort(), ["2011-03-14", "2012-08-02"]);
});

test("one photo serves a player and an article gallery, and cannot be deleted while used", async () => {
  const [player] = await db.select().from(schema.players).where(eq(schema.players.id, data.players.namesakeOlder));
  const gallery = await db.select().from(schema.articlePhotos).where(eq(schema.articlePhotos.photoId, data.photos.shared));
  assert.equal(player.photoId, data.photos.shared);
  assert.equal(gallery.length, 1);
  await assert.rejects(db.delete(schema.photos).where(eq(schema.photos.id, data.photos.shared)), refusedBy(/FOREIGN KEY/));
});

test("two goals without a minute are kept as they are", async () => {
  const goals = await db.select().from(schema.gameEvents)
    .where(and(eq(schema.gameEvents.gameId, data.games.homeWin), eq(schema.gameEvents.kind, "goal"), isNull(schema.gameEvents.minute)));
  assert.equal(goals.length, 2);
});

test("each sport has its main team and current season", async () => {
  const sports = await db.select().from(schema.sports).orderBy(schema.sports.id);
  assert.deepEqual(sports.map((sport) => [sport.key, sport.mainTeamId, sport.currentSeasonId]), [
    ["football", data.teams.main, data.seasons.football], ["futsal", data.teams.futsalU15, data.seasons.futsal],
  ]);
});

/** drizzle wraps the SQLite refusal; the constraint that refused is named in the cause. */
function refusedBy(pattern: RegExp) {
  return (error: Error & { cause?: Error }) => pattern.test(error.cause?.message ?? error.message);
}
