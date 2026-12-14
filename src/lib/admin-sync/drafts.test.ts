import assert from "node:assert/strict";
import { test } from "node:test";

import { dropAnswered, hold, type HeldMap, liveValue, staleCards } from "./drafts";

// What the admin entered on the cards survives a refused batch where the cards did not change.

const cardsNow = [{ proposalId: 1, version: "v1" }, { proposalId: 2, version: "v2-new" }, { proposalId: 3, version: "v3" }];

function entered(): HeldMap<string> {
  let held: HeldMap<string> = {};
  held = hold(held, 1, "v1", "a");
  held = hold(held, 2, "v2", "b");
  held = hold(held, 3, "v3", "c");
  return held;
}

test("an entry is live only while its card keeps the version it was entered on", () => {
  const held = entered();
  assert.equal(liveValue(held, cardsNow[0]), "a");
  assert.equal(liveValue(held, cardsNow[1]), null, "the card changed: the entry is not used");
  assert.equal(liveValue(held, { proposalId: 9, version: "x" }), null);
});

test("a stale batch: the unchanged cards keep their entries, the changed one says «novecojis»", () => {
  const held = entered();
  assert.deepEqual(staleCards(cardsNow, held, [2]), [2]);
  assert.equal(liveValue(held, cardsNow[0]), "a");
  assert.equal(liveValue(held, cardsNow[2]), "c");
});

test("a card whose entry is of an older version is marked even when the refusal did not name it", () => {
  assert.deepEqual(staleCards(cardsNow, entered(), []), [2]);
});

test("a saved batch drops only the answered cards' entries", () => {
  const held = dropAnswered(entered(), [1, 3]);
  assert.deepEqual(Object.keys(held), ["2"]);
});

test("clearing an entry removes it", () => {
  assert.deepEqual(hold(entered(), 1, "v1", null)[1], undefined);
});
