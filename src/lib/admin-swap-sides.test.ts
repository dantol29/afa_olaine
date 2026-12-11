import assert from "node:assert/strict";
import { test } from "node:test";

import { swapSidesText } from "@/lib/admin-swap-sides";

const facts = { homeScore: 2, awayScore: 1, homePenalties: null, awayPenalties: null, events: 3, lineups: 11, staff: 0, hasSources: true };

test("the window lists the turned score and the rows, and says what the load will no longer change", () => {
  const text = swapSidesText(facts);
  assert.deepEqual(text.changes, [
    { label: "Rezultāts", before: "2:1", after: "1:2" },
    { label: "Protokola rindu puses", before: "", after: "apmainās (notikumi: 3, sastāvā: 11)" },
  ]);
  assert.match(text.load[0], /ielāde tās rezultātu un protokolu vairs nemainīs pati/);
});

test("a level score without a protocol changes nothing the load would respect, and says so", () => {
  const text = swapSidesText({ ...facts, homeScore: 1, awayScore: 1, events: 0, lineups: 0 });
  assert.match(text.load[0], /turpinās to atjaunot/);
});

test("a game entered by hand says nothing about the load", () => {
  assert.deepEqual(swapSidesText({ ...facts, hasSources: false }).load, []);
});
