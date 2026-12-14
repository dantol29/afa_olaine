import assert from "node:assert/strict";
import { test } from "node:test";

import { currentSeasonId, currentSeasonIds } from "@/lib/rules/season";

test("the current season is the sport's own; a sport being prepared has none", () => {
  assert.equal(currentSeasonId({ currentSeasonId: 4 }), 4);
  assert.equal(currentSeasonId({ currentSeasonId: null }), null);
  assert.deepEqual([...currentSeasonIds([{ currentSeasonId: 4 }, { currentSeasonId: null }, { currentSeasonId: 7 }])], [4, 7]);
});
