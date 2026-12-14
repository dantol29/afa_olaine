import assert from "node:assert/strict";
import { describe, test } from "node:test";

import { failedInARow, failedText, longestText, STREAK_LIMIT, summarizeWeek } from "./stats";

describe("sync statistics shaping", () => {
  test("failures in a row stop at the first success and skip a running row", () => {
    assert.equal(failedInARow([]), 0);
    assert.equal(failedInARow([{ status: "success" }, { status: "error" }]), 0);
    assert.equal(failedInARow([{ status: "running" }, { status: "error" }, { status: "partial" }, { status: "success" }, { status: "error" }]), 2);
  });

  test("the cap is shown as N+", () => {
    assert.equal(failedText(2), "2");
    assert.equal(failedText(STREAK_LIMIT), `${STREAK_LIMIT}+`);
  });

  test("the week totals and the longest run; an empty week has none", () => {
    const week = summarizeWeek([
      { status: "success", startedAt: 0, finishedAt: 5_000, addedCount: 2, autoChangedCount: 1 },
      { status: "error", startedAt: 10_000, finishedAt: 75_000, addedCount: 0, autoChangedCount: 0 },
      { status: "partial", startedAt: 100_000, finishedAt: null, addedCount: 1, autoChangedCount: 3 },
    ]);
    assert.deepEqual(week, { runs: 3, added: 3, changed: 4, errorRuns: 1, partialRuns: 1, longestMs: 65_000 });
    assert.equal(longestText(week.longestMs), "1 min 5 s");
    assert.deepEqual(summarizeWeek([]), { runs: 0, added: 0, changed: 0, errorRuns: 0, partialRuns: 0, longestMs: null });
    assert.equal(longestText(null), "—");
  });
});
