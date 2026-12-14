import assert from "node:assert/strict";
import { before, test } from "node:test";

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
