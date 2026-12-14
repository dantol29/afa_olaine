import assert from "node:assert/strict";
import { describe, test } from "node:test";

import { splitAdminSchedule } from "@/lib/admin-schedule-list";

// 22 November 2026, 09:00 in Riga: nothing of the day's rows has ended yet.
const NOW = Date.UTC(2026, 10, 22, 7, 0);
const rows = [
  { id: 1, date: "2026-09-01", startTime: "12:00", endTime: "13:00" },
  { id: 2, date: "2026-11-25", startTime: "18:00", endTime: "19:00" },
  { id: 3, date: "2026-11-22", startTime: "10:00", endTime: "11:00" },
  { id: 4, date: "2026-11-21", startTime: "09:00", endTime: "10:00" },
  { id: 5, date: "2026-11-21", startTime: "15:00", endTime: "16:00" },
  { id: 6, date: "2026-10-23", startTime: "12:00", endTime: "13:00" },
  { id: 7, date: "2026-10-22", startTime: "12:00", endTime: "13:00" },
];

const ids = (list: { id: number }[]) => list.map((row) => row.id);

describe("splitAdminSchedule", () => {
  test("lists today and later first, nearest on top", () => {
    assert.deepEqual(ids(splitAdminSchedule(rows, NOW, false).upcoming), [3, 2]);
  });

  test("lists the last 30 days of past rows, latest on top, and counts the hidden ones", () => {
    const { past, hiddenPastCount } = splitAdminSchedule(rows, NOW, false);
    assert.deepEqual(ids(past), [5, 4, 6]);
    assert.equal(hiddenPastCount, 2);
  });

  test("lists every past row on request", () => {
    const { past, hiddenPastCount } = splitAdminSchedule(rows, NOW, true);
    assert.deepEqual(ids(past), [5, 4, 6, 7, 1]);
    assert.equal(hiddenPastCount, 0);
  });

  test("a multi-day event stays upcoming until its last day is over, and counts as recent by that day", () => {
    const camp = [
      { id: 8, date: "2026-11-20", endDate: "2026-11-24", startTime: "10:00", endTime: "11:00" },
      { id: 9, date: "2026-10-10", endDate: "2026-10-30", startTime: "10:00", endTime: "11:00" },
      { id: 10, date: "2026-11-19", endDate: "2026-11-21", startTime: "10:00", endTime: "11:00" },
    ];
    const { upcoming, past } = splitAdminSchedule(camp, NOW, false);
    assert.deepEqual(ids(upcoming), [8]);
    assert.deepEqual(ids(past), [10, 9]);
  });

  test("an event is past from its end time on its last day, whatever the system's time zone", () => {
    // 10:00–12:00 on 22 November in Riga (UTC+2); the camp ends at 12:00 the same day.
    const today = [
      { id: 11, date: "2026-11-22", startTime: "10:00", endTime: "12:00" },
      { id: 12, date: "2026-11-20", endDate: "2026-11-22", startTime: "10:00", endTime: "12:00" },
    ];
    const end = Date.UTC(2026, 10, 22, 10, 0);
    const original = process.env.TZ;
    try {
      for (const zone of ["Europe/Riga", "America/New_York", "Asia/Tokyo", "UTC"]) {
        process.env.TZ = zone;
        assert.deepEqual(ids(splitAdminSchedule(today, end - 60_000, false).upcoming), [12, 11], zone);
        assert.deepEqual(ids(splitAdminSchedule(today, end, false).past), [11, 12], zone);
      }
    } finally {
      if (original === undefined) delete process.env.TZ;
      else process.env.TZ = original;
    }
  });
});
