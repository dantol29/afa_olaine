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

  test("a merge's rows are passed over: a value the sync set stays the sync's, a value the admin set stays manual", () => {
    const merged = { merge: 12 };
    const syncSet = row("sync", "games", "create", { venue_id: 12, start_time: "10:00" });
    const moved = row("admin", "games", "update", { venue_id: 70, ...merged });
    assert.deepEqual(readGameHistory([syncSet, moved]).manualFields, [], "moved by the merge: still the sync's");
    const adminSet = row("admin", "games", "update", { venue_id: 12 });
    assert.deepEqual(readGameHistory([syncSet, adminSet, moved]).manualFields, ["venueId"], "set by the admin before: still manual");
    // Without the mark the same move is an admin's value, as before.
    assert.deepEqual(readGameHistory([syncSet, row("admin", "games", "update", { venue_id: 70 })]).manualFields, ["venueId"]);
  });

  test("a merge moving or deleting protocol rows does not make the protocol manual", () => {
    const mark = row("sync", "games", "update", { ...PROTOCOL_REPLACED_MARK });
    const moved = row("admin", "game_events", "update", { game_id: 5, player_id: 3, merge: 4 });
    const dropped = row("admin", "game_lineups", "delete", { merge: 4 });
    assert.equal(readGameHistory([mark, moved, dropped]).protocolManual, false);
    assert.equal(readGameHistory([moved]).protocolManual, false, "never replaced: still only real edits count");
  });

  test("entry roster rows: a merge's move of the player keeps who set number and position; the admin's pick in it is manual", () => {
    const created = row("sync", "entry_rosters", "create", { number: 7, position: "Aizsargs" });
    const moved = row("admin", "entry_rosters", "update", { player_id: 3, entry_id: 1, merge: 4 });
    assert.deepEqual(readEntryRosterHistory([created, moved]), []);
    // A number the admin keeps from the merged row is written without the mark (the writer refuses it marked).
    assert.deepEqual(readEntryRosterHistory([created, moved, row("admin", "entry_rosters", "update", { number: 9, entry_id: 1 })]), ["number"]);
  });

  test("entry roster rows: number and position set last by the admin", () => {
    assert.deepEqual(readEntryRosterHistory([
      row("admin", "entry_rosters", "create", { number: 7, position: null }),
      row("sync", "entry_rosters", "update", { position: "Aizsargs" }),
    ]), ["number"]);
  });
});
