import assert from "node:assert/strict";
import { describe, test } from "node:test";

import { reorderScope, renumber, renumberCircle } from "@/lib/list-order";

const rows = (...places: (number | null)[]) => places.map((place, index) => ({ id: index + 1, place }));

describe("reorderScope", () => {
  test("the shown rows swap places; hidden rows and rows of another group stay where they are", () => {
    // 2 and 4 are not shown (an inactive team, a team of the other sport).
    assert.deepEqual(reorderScope([1, 2, 3, 4, 5], [5, 1, 3]), [5, 2, 1, 4, 3]);
  });

  test("a row the group does not know of, added since, is not lost", () => {
    assert.deepEqual(reorderScope([1, 9, 2], [2, 1]), [2, 9, 1]);
  });
});

describe("renumber", () => {
  test("only rows whose number differs are returned", () => {
    assert.deepEqual(renumber([2, 1, 3], new Map([[1, 0], [2, 1], [3, 2]]), [0, 1, 2]), [
      { id: 2, from: 1, to: 0 }, { id: 1, from: 0, to: 1 },
    ]);
  });
});

describe("renumberCircle", () => {
  test("an order that did not change writes nothing, whatever its numbers are", () => {
    assert.deepEqual(renumberCircle(rows(10, 20, null), [[1, 2, 3]], "fromOne"), []);
  });

  test("from zero over the whole circle, hidden rows in place", () => {
    assert.deepEqual(renumberCircle(rows(0, 0, 0), [[3, 1]], "fromZero"), [
      { id: 2, from: 0, to: 1 }, { id: 1, from: 0, to: 2 },
    ]);
  });

  test("seasons keep the sport's own numbers, the top one the largest", () => {
    assert.deepEqual(renumberCircle(rows(2027, 2026, 2025), [[2, 1, 3]], "season"), [
      { id: 2, from: 2026, to: 2027 }, { id: 1, from: 2027, to: 2026 },
    ]);
  });

  test("seasons with an empty or a repeated number are numbered anew, the top one the largest", () => {
    assert.deepEqual(renumberCircle(rows(5, 5, null), [[3, 1, 2]], "season"), [
      { id: 3, from: null, to: 3 }, { id: 1, from: 5, to: 2 }, { id: 2, from: 5, to: 1 },
    ]);
  });
});
