import assert from "node:assert/strict";
import { describe, test } from "node:test";

import { formatJournalClock, formatJournalDay, groupJournalByDay } from "@/lib/admin-journal-format";

// The journal's feed: rows under the day they happened on in Riga.

const at = (id: number, createdAt: number) => ({ id, createdAt });
const shape = (days: ReturnType<typeof groupJournalByDay<ReturnType<typeof at>>>) => days.map(({ day, rows }) => [day, rows.map((row) => row.id)]);

describe("days of the journal", () => {
  test("the day turns at midnight in Riga, in summer and in winter", () => {
    // Summer is UTC+3, winter UTC+2.
    const rows = [
      at(4, Date.UTC(2026, 11, 1, 22, 0)), // 02.12. 00:00
      at(3, Date.UTC(2026, 11, 1, 21, 59)), // 01.12. 23:59
      at(2, Date.UTC(2026, 6, 1, 21, 0)), // 02.07. 00:00
      at(1, Date.UTC(2026, 6, 1, 20, 59)), // 01.07. 23:59
    ];
    assert.deepEqual(shape(groupJournalByDay(rows)), [["2026-12-02", [4]], ["2026-12-01", [3]], ["2026-07-02", [2]], ["2026-07-01", [1]]]);
  });

  test("keeps the order given, within a day and between days", () => {
    const noon = (day: number) => Date.UTC(2026, 4, day, 9);
    assert.deepEqual(shape(groupJournalByDay([at(3, noon(12) + 60_000), at(2, noon(12)), at(1, noon(11))])), [["2026-05-12", [3, 2]], ["2026-05-11", [1]]]);
  });

  test("a day without rows has no heading, and no rows give no days", () => {
    const rows = [at(2, Date.UTC(2026, 4, 12, 9)), at(1, Date.UTC(2026, 4, 9, 9))];
    assert.deepEqual(shape(groupJournalByDay(rows)).map(([day]) => day), ["2026-05-12", "2026-05-09"]);
    assert.deepEqual(groupJournalByDay([]), []);
  });

  test("a row written out of turn joins its day instead of repeating the heading", () => {
    const rows = [at(3, Date.UTC(2026, 4, 12, 9)), at(2, Date.UTC(2026, 4, 11, 20)), at(1, Date.UTC(2026, 4, 12, 8))];
    assert.deepEqual(shape(groupJournalByDay(rows)), [["2026-05-12", [3, 1]], ["2026-05-11", [2]]]);
  });

  test("the heading names the weekday and the whole date, the line only the time in Riga", () => {
    assert.equal(formatJournalDay("2026-12-13"), "Svētdiena, 13.12.2026.");
    assert.equal(formatJournalClock(Date.UTC(2026, 6, 1, 21, 5)), "00:05");
  });
});
