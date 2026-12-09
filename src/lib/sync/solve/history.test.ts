import assert from "node:assert/strict";
import { describe, test } from "node:test";

import { PROTOCOL_REPLACED } from "../../write/audit-write";
import { PROTOCOL_REPLACED_MARK, readEntryRosterHistory, readGameHistory, type AuditRow } from "./history";

let nextId = 0;
const row = (actor: AuditRow["actor"], tableName: string, action: AuditRow["action"], after: Record<string, unknown> | null): AuditRow =>
  ({ id: ++nextId, actor, tableName, action, before: null, after });

describe("readGameHistory", () => {
  test("the mark is the write layer's own", () => {
    assert.deepEqual(PROTOCOL_REPLACED_MARK, PROTOCOL_REPLACED);
  });

  test("a field is manual when the admin set it last; left empty at creation is not manual", () => {
    const history = readGameHistory([
      row("admin", "games", "create", { date: "2026-05-02", start_time: "10:00", venue_id: 70, home_score: null, away_score: null, status: "normal", extra_time: false, round: "" }),
      row("sync", "games", "update", { start_time: "11:00" }),
      row("admin", "games", "update", { home_score: 1, away_score: 0 }),
    ]);
    assert.deepEqual(history.manualFields, ["date", "venueId", "score"]);
  });

  test("an admin clearing a field makes it manual; a later sync write makes it automatic again", () => {
    assert.deepEqual(readGameHistory([row("sync", "games", "create", { attendance: 50 }), row("admin", "games", "update", { attendance: null })]).manualFields, ["attendance"]);
    assert.deepEqual(readGameHistory([row("admin", "games", "update", { round: "1" }), row("sync", "games", "update", { round: "2" })]).manualFields, []);
  });

  test("the protocol version is the last replacement mark; an admin edit after it makes the protocol manual", () => {
    const before = row("admin", "game_events", "create", { game_id: 5 });
    const mark = row("sync", "games", "update", { ...PROTOCOL_REPLACED_MARK });
    const synced = row("sync", "game_events", "create", { game_id: 5 });
    assert.deepEqual(readGameHistory([before, mark, synced]), { manualFields: [], protocolManual: false, protocolVersion: mark.id });
    const edit = row("admin", "game_events", "delete", null);
    assert.equal(readGameHistory([before, mark, synced, edit]).protocolManual, true);
    // Never replaced: any admin edit of a part counts.
    assert.equal(readGameHistory([before]).protocolManual, true);
  });

  test("the admin replacing the whole protocol last makes it manual; a later replacement by the sync does not", () => {
    const adminMark = row("admin", "games", "update", { ...PROTOCOL_REPLACED_MARK });
    const parts = row("admin", "game_events", "create", { game_id: 5 });
    assert.deepEqual(readGameHistory([adminMark]), { manualFields: [], protocolManual: true, protocolVersion: adminMark.id });
    const syncMark = row("sync", "games", "update", { ...PROTOCOL_REPLACED_MARK });
    assert.deepEqual(readGameHistory([parts, adminMark, syncMark]), { manualFields: [], protocolManual: false, protocolVersion: syncMark.id });
  });

  test("entry roster rows: number and position set last by the admin", () => {
    assert.deepEqual(readEntryRosterHistory([
      row("admin", "entry_rosters", "create", { number: 7, position: null }),
      row("sync", "entry_rosters", "update", { position: "Aizsargs" }),
    ]), ["number"]);
  });
});
