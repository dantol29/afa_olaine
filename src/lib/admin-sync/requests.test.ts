import assert from "node:assert/strict";
import { describe, test } from "node:test";

import {
  answerText, dayBars, isFailed, requestsText, formatBytes, formatCount, formatSeconds, periodDays, periodStart, parseRequestFilters, rigaDayStart, shortDay,
} from "./requests";

// Shaping of Ielāde → Pieprasījumi: filters from the address, Riga days in winter and summer, bars, numbers in Latvian.

const HOUR = 60 * 60 * 1000;
const NBSP = " ";

describe("filters from the address", () => {
  test("allowed values only; the first of a repeated parameter; an unknown connection means all", () => {
    assert.deepEqual(parseRequestFilters({}, [1, 2]), { days: 7, sourceId: null });
    assert.deepEqual(parseRequestFilters({ dienas: "30", pieslegums: "2" }, [1, 2]), { days: 30, sourceId: 2 });
    assert.deepEqual(parseRequestFilters({ dienas: ["90", "7"], pieslegums: ["1", "2"] }, [1, 2]), { days: 90, sourceId: 1 });
    assert.deepEqual(parseRequestFilters({ dienas: "365", pieslegums: "9" }, [1, 2]), { days: 7, sourceId: null });
    assert.deepEqual(parseRequestFilters({ dienas: "30.0", pieslegums: "1 OR 1=1" }, [1, 2]), { days: 7, sourceId: null });
    assert.deepEqual(parseRequestFilters({ dienas: "", pieslegums: "" }, [1]), { days: 7, sourceId: null });
  });
});

describe("Riga days", () => {
  test("a day starts at Riga midnight in winter (UTC+2) and summer (UTC+3)", () => {
    assert.equal(rigaDayStart("2026-01-15"), Date.UTC(2026, 0, 14, 22));
    assert.equal(rigaDayStart("2026-07-15"), Date.UTC(2026, 6, 14, 21));
    // The day summer time begins (29 March 2026) still starts at winter midnight.
    assert.equal(rigaDayStart("2026-03-29"), Date.UTC(2026, 2, 28, 22));
  });

  test("the period is today and the days before it, oldest first", () => {
    const now = Date.UTC(2026, 11, 10, 22, 30); // 00:30 on 11 December in Riga
    assert.deepEqual(periodDays(now, 7), ["2026-12-05", "2026-12-06", "2026-12-07", "2026-12-08", "2026-12-09", "2026-12-10", "2026-12-11"]);
    assert.equal(periodStart(now, 7), Date.UTC(2026, 11, 4, 22));
    assert.equal(periodDays(now, 90).length, 90);
    assert.equal(new Set(periodDays(Date.UTC(2026, 3, 1), 90)).size, 90, "no day twice across a clock change");
  });

  test("hours fold into Riga days; the bars are against the highest day", () => {
    const days = ["2026-12-09", "2026-12-10"];
    const bars = dayBars([
      { hour: Date.UTC(2026, 11, 9, 21) / HOUR, count: 3, errors: 1 }, // 23:00 on the 9th in Riga
      { hour: Date.UTC(2026, 11, 9, 22) / HOUR, count: 6, errors: 0 }, // 00:00 on the 10th in Riga
      { hour: Date.UTC(2026, 10, 1) / HOUR, count: 50, errors: 0 }, // outside the period
    ], days);
    assert.deepEqual(bars, [
      { day: "2026-12-09", count: 3, errors: 1, heightPercent: 50 },
      { day: "2026-12-10", count: 6, errors: 0, heightPercent: 100 },
    ]);
    assert.deepEqual(dayBars([], days).map((bar) => bar.heightPercent), [0, 0]);
  });
});

describe("numbers and labels", () => {
  test("counts, seconds and sizes the Latvian way", () => {
    // Latvian groups thousands from five digits on.
    assert.equal(formatCount(1240), "1240");
    assert.equal(formatCount(12400), `12${NBSP}400`);
    assert.equal(formatSeconds(912), "0,9 s");
    assert.equal(formatSeconds(null), "—");
    assert.equal(formatBytes(512), "512 B");
    assert.equal(formatBytes(3.4 * 1024), "3,4 kB");
    assert.equal(formatBytes(38 * 1024 * 1024), "38,0 MB");
    assert.equal(shortDay("2026-12-10"), "10.12.");
  });

  test("the answer is the HTTP status, or what happened when there is none to show", () => {
    assert.equal(answerText({ outcome: "ok", httpStatus: 200 }), "200");
    assert.equal(answerText({ outcome: "http_error", httpStatus: 404 }), "404");
    assert.equal(answerText({ outcome: "too_large", httpStatus: 200 }), "par lielu");
    assert.equal(answerText({ outcome: "network_error", httpStatus: null }), "tīkla kļūda");
    assert.equal(answerText({ outcome: "refused", httpStatus: null }), "atteikts");
    assert.equal(answerText({ outcome: "redirect", httpStatus: 301 }), "novirzīšana");
    assert.deepEqual(["ok", "http_error", "too_large", "refused"].map(isFailed), [false, true, true, false]);
  });

  test("one request reads in the singular after 1, 21, 31 (not 11)", () => {
    assert.deepEqual([0, 1, 2, 11, 21, 31, 101, 111].map(requestsText), [
      "0 pieprasījumi", "1 pieprasījums", "2 pieprasījumi", "11 pieprasījumi", "21 pieprasījums", "31 pieprasījums", "101 pieprasījums", "111 pieprasījumi",
    ]);
  });
});
