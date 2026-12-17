import assert from "node:assert/strict";
import { test } from "node:test";

import { parseListSort, sortListRows } from "./list-sort";

const COLUMNS = ["name", "games"] as const;

test("the sort comes from the address; an unknown column is the usual one, and the turn only counts for its own column", () => {
  assert.deepEqual(parseListSort({ sort: "games", dir: "reverse" }, COLUMNS, "name"), { sort: "games", reversed: true });
  assert.deepEqual(parseListSort({ sort: "nonsense", dir: "reverse" }, COLUMNS, "name"), { sort: "name", reversed: false });
  assert.deepEqual(parseListSort({}, COLUMNS, "name"), { sort: "name", reversed: false });
});

test("text goes A to Z (Latvian order), figures largest first, and reversed turns either round", () => {
  const rows = [{ name: "Ērgļi", games: 2 }, { name: "Alūksne", games: 5 }, { name: "Zilupe", games: 2 }];
  assert.deepEqual(sortListRows(rows, (row) => row.name, true, false).map((row) => row.name), ["Alūksne", "Ērgļi", "Zilupe"]);
  assert.deepEqual(sortListRows(rows, (row) => row.name, true, true).map((row) => row.name), ["Zilupe", "Ērgļi", "Alūksne"]);
  assert.deepEqual(sortListRows(rows, (row) => row.games, false, false).map((row) => row.games), [5, 2, 2]);
  assert.deepEqual(sortListRows(rows, (row) => row.games, false, true).map((row) => row.games), [2, 2, 5]);
});
