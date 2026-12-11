import assert from "node:assert/strict";
import { test } from "node:test";

import { PLAYER_SEARCH_LIMIT, searchPlayers } from "@/lib/admin-sync/player-search";

const players = [
  { id: 1, name: "Kirills Liepiņš", birthdate: "2009-02-11" },
  { id: 2, name: "Kirills Ozols", birthdate: null },
  { id: 3, name: "Anna Bērziņa", birthdate: null },
];
const ids = (rowName: string, query = "") => searchPlayers(players, rowName, query).map((player) => player.id);

test("with nothing typed: names like the source's, a one-letter slip included, the likest first", () => {
  assert.deepEqual(ids("Kirils Liepiņš"), [1, 2]);
  assert.deepEqual(ids("Pavisam Cits"), []);
});

test("typing looks through everyone, ignoring diacritics and word order", () => {
  assert.deepEqual(ids("Pavisam Cits", "berz"), [3]);
  assert.deepEqual(ids("Pavisam Cits", "ozols kir"), [2]);
});

test("the list is short", () => {
  const many = Array.from({ length: 20 }, (_, index) => ({ id: index, name: `Jānis Nr${index}`, birthdate: null }));
  assert.equal(searchPlayers(many, "x", "janis").length, PLAYER_SEARCH_LIMIT);
});
