import assert from "node:assert/strict";
import { before, test } from "node:test";

import { eq } from "drizzle-orm";

import * as schema from "@/db/schema";
import { loadGameFilterChoices, loadGameFormChoices } from "@/lib/admin-games-data";
import { loadChampionshipList, loadEntryCard } from "@/lib/admin-sports-data";
import { countEntryTabs } from "@/lib/admin-tab-counts";

import { insertDataset, type Dataset } from "../../test/dataset";
import { applySchema, db } from "../../test/db";

let data: Dataset;

before(async () => {
  await applySchema();
  data = await insertDataset(db);
});

test("each championship lists our entries with the same numbers as the entry's own card", async () => {
  const listed = (await loadChampionshipList()).flatMap((group) => group.seasons).flatMap((season) => season.championships).flatMap((championship) => championship.entries);
  const first = listed.find((entry) => entry.id === data.entries.first)!;
  const card = (await loadEntryCard(first.id))!;
  const tabs = await countEntryTabs(first.id);
  assert.deepEqual([first.name, first.games, first.players, first.sources.length, first.teams.length], [card.name, card.gameCount, tabs.roster, tabs.sources, card.teamIds.length]);
});

test("championship lists put the homepage's main one first and the rest by name", async () => {
  const at = { seasonId: data.seasons.football, createdAt: Date.now() };
  const [, main] = await db.insert(schema.championships).values([{ ...at, name: "Ābolu kauss" }, { ...at, name: "Zelta kauss" }]).returning();
  const [entry] = await db.insert(schema.entries).values({ championshipId: main.id, name: "AFA kausā", createdAt: Date.now() }).returning();
  await db.insert(schema.entryTeams).values({ entryId: entry.id, teamId: data.teams.main });
  // The place of the dataset's league no longer says anything about the lists.
  await db.update(schema.championships).set({ sortOrder: 1 }).where(eq(schema.championships.id, data.championships.league));

  const football = (await loadChampionshipList()).find((group) => group.sport.id === data.sports.football)!;
  const listedHere = football.seasons.find((season) => season.id === data.seasons.football)!.championships;
  const expected = ["Zelta kauss", "Ābolu kauss", "Parauga līga U15"];
  assert.deepEqual(listedHere.map((championship) => championship.name), expected);
  assert.deepEqual(listedHere.map((championship) => championship.isMain), [true, false, false]);
  assert.deepEqual((await loadGameFormChoices()).championships.map((championship) => championship.name), expected);
  assert.deepEqual((await loadGameFilterChoices(true)).championships.map((championship) => championship.name), expected);
});
