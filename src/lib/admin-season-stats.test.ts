import assert from "node:assert/strict";
import { before, test } from "node:test";

import { eq } from "drizzle-orm";

import * as schema from "@/db/schema";

import { insertDataset, type Dataset } from "../../test/dataset";
import { applySchema, db } from "../../test/db";
import { loadPlayerCoachHistory } from "./admin-season-stats";

// A person who is a player and also an official: the player's page adds the figures of their «Vadība» record.

let data: Dataset;

before(async () => {
  await applySchema();
  data = await insertDataset(db);
  await db.insert(schema.gameStaff).values({ gameId: data.games.homeWin, side: "home", staffId: data.staff.coach, roleText: "Galvenais treneris", createdAt: 0 });
  // A card of an official who did not take the field carries only the name.
  await db.insert(schema.gameEvents).values({ gameId: data.games.homeWin, kind: "yellow", side: "home", playerId: null, playerName: "Andris Trenerītis", minute: 40, createdAt: 0 });
});

test("a player whose «Vadība» record is linked gets the official's games and cards, by entry", async () => {
  await db.update(schema.staff).set({ playerId: data.players.senior }).where(eq(schema.staff.id, data.staff.coach));
  const rows = await loadPlayerCoachHistory(data.players.senior);
  assert.equal(rows.length, 1);
  assert.deepEqual([rows[0].entryId, rows[0].games, rows[0].yellow, rows[0].red, rows[0].role], [data.entries.first, 1, 1, 0, "Galvenais treneris"]);
});

test("a player with no linked «Vadība» record gets nothing", async () => {
  assert.deepEqual(await loadPlayerCoachHistory(data.players.goalkeeper), []);
});
