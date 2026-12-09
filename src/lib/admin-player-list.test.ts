import assert from "node:assert/strict";
import { test } from "node:test";

import { filterPlayerList, parsePlayerListFilters } from "@/lib/admin-player-list";

// The Spēlētāji list filters. Required change 13: a player without any team is found with "bez komandas".

const ALL = parsePlayerListFilters({});
const players = [
  { id: 1, name: "Pēteris Paraugs", status: "active" as const, isVisible: true },
  { id: 2, name: "paraugs pēteris", status: "former" as const, isVisible: true },
  { id: 3, name: "Jānis Bezkomandas", status: "external" as const, isVisible: false },
  { id: 4, name: "Kārlis Futzālists", status: "active" as const, isVisible: true },
];
const FOOTBALL = 10;
const FUTSAL = 20;
const rosters = [
  { playerId: 1, teamId: 100, sportId: FOOTBALL },
  { playerId: 2, teamId: 100, sportId: FOOTBALL },
  { playerId: 4, teamId: 200, sportId: FUTSAL },
];

const ids = (filters: Record<string, string>) => filterPlayerList(players, rosters, parsePlayerListFilters(filters)).map((player) => player.id);

test("no filters: everyone, namesakes marked whatever the word order and case", () => {
  assert.deepEqual(filterPlayerList(players, rosters, ALL).map((player) => [player.id, player.hasNamesake]), [[1, true], [2, true], [3, false], [4, false]]);
});

test("'bez komandas' finds the player never put in any roster", () => {
  assert.deepEqual(ids({ bez: "1" }), [3]);
});

test("status, shown / hidden, sport and team narrow the list; unknown values mean all", () => {
  assert.deepEqual(ids({ statuss: "former" }), [2]);
  assert.deepEqual(ids({ statuss: "coach" }), [1, 2, 3, 4]);
  assert.deepEqual(ids({ redzams: "0" }), [3]);
  assert.deepEqual(ids({ redzams: "1" }), [1, 2, 4]);
  assert.deepEqual(ids({ sports: String(FUTSAL) }), [4]);
  assert.deepEqual(ids({ komanda: "100", statuss: "active" }), [1]);
  assert.deepEqual(ids({ komanda: "x" }), [1, 2, 3, 4]);
});
