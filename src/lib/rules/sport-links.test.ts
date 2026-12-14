import assert from "node:assert/strict";
import { test } from "node:test";

import { sportLinkProblems } from "@/lib/rules/sport-links";

const FOOTBALL = { id: 1 };

test("an active main team and a season of the same sport are fine; empty links are allowed while preparing", () => {
  assert.deepEqual(sportLinkProblems(FOOTBALL, { sportId: 1, isActive: true }, { sportId: 1 }), []);
  assert.deepEqual(sportLinkProblems(FOOTBALL, null, null), []);
});

test("a main team of another sport or an inactive one, and a season of another sport, are refused", () => {
  assert.deepEqual(sportLinkProblems(FOOTBALL, { sportId: 2, isActive: true }, null), ["main-team-other-sport"]);
  assert.deepEqual(sportLinkProblems(FOOTBALL, { sportId: 1, isActive: false }, null), ["main-team-inactive"]);
  assert.deepEqual(sportLinkProblems(FOOTBALL, null, { sportId: 2 }), ["season-other-sport"]);
});
