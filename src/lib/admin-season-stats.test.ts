import assert from "node:assert/strict";
import { before, test } from "node:test";

import { eq } from "drizzle-orm";

import * as schema from "@/db/schema";

import { insertDataset, type Dataset } from "../../test/dataset";
import { applySchema, db } from "../../test/db";
import { loadEntryGuestFigures, loadPlayerCoachHistory } from "./admin-season-stats";
import { loadGameLinesByIds, loadStaffGames } from "./admin-sports-data";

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
  // The card says in which game and minute it was, so the page can link to the game.
  assert.deepEqual(rows[0].cards.map((card) => [card.gameId, card.kind, card.minute]), [[data.games.homeWin, "yellow", 40]]);
});

test("a player with no linked «Vadība» record gets nothing", async () => {
  assert.deepEqual(await loadPlayerCoachHistory(data.players.goalkeeper), []);
});

test("the games of an official are those whose protocol lists them, with no other", async () => {
  const lines = await loadStaffGames(data.staff.coach);
  assert.deepEqual(lines.map((line) => line.id), [data.games.homeWin]);
  assert.deepEqual(await loadStaffGames(-1), []);
});

test("games by id: the ones asked for, and nothing for an empty list", async () => {
  assert.deepEqual((await loadGameLinesByIds([data.games.homeWin])).map((line) => line.id), [data.games.homeWin]);
  assert.deepEqual(await loadGameLinesByIds([]), []);
});

test("the guests of an entry come with their games in it and whether any team's roster already has them", async () => {
  const [stranger] = await db.insert(schema.players).values({ name: "Nezināmais Viesis", birthdate: "2010-01-01", status: "active", isVisible: false, createdAt: 0 }).returning();
  const figures = await loadEntryGuestFigures(data.entries.first, [data.players.goalkeeper, stranger.id, data.players.namesakeOlder]);
  assert.deepEqual(figures, [
    { playerId: data.players.goalkeeper, games: 1, isKnown: true },
    { playerId: stranger.id, games: 0, isKnown: false },
    { playerId: data.players.namesakeOlder, games: 1, isKnown: true },
  ]);
  assert.deepEqual(await loadEntryGuestFigures(data.entries.first, []), []);
});
