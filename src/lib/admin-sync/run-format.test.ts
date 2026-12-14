import assert from "node:assert/strict";
import { describe, test } from "node:test";

import { formatRunShort, statusLabel } from "@/lib/admin-sync/run-format";
import { WRITE_RIGHT_MS } from "@/lib/sync/run/limits";

const now = Date.UTC(2026, 5, 1);

test("a run older than its right to write reads as cut off, not as going on", () => {
  assert.equal(statusLabel({ status: "running", startedAt: now - 1000 }, { now }), "notiek");
  assert.equal(statusLabel({ status: "running", startedAt: now - WRITE_RIGHT_MS }, { now }), "pārtraukta");
});

test("a run that had no source to read does not read as a success", () => {
  assert.equal(statusLabel({ status: "success", startedAt: now }, { sourceCount: 0, now }), "nebija neviena avota");
  assert.equal(statusLabel({ status: "success", startedAt: now }, { sourceCount: 2, now }), "izdevās");
  assert.equal(statusLabel({ status: "success", startedAt: now }, { now }), "izdevās", "a connection's own row has no count");
  assert.equal(statusLabel({ status: "error", startedAt: now }, { sourceCount: 0, now }), "kļūda");
});

describe("a load named by its time", () => {
  test("day, month and the time of Riga, in winter and in summer", () => {
    assert.equal(formatRunShort(Date.UTC(2026, 11, 10, 19, 40)), "10.12. 21:40");
    assert.equal(formatRunShort(Date.UTC(2026, 5, 1, 21, 5)), "02.06. 00:05");
  });
});
