import assert from "node:assert/strict";
import { describe, test } from "node:test";

import {
  hasPageEnd, loadHtml, makeIsoDate, normalizeText, parseCount, parseDottedDate, parseHhMm, parseMinute, parseMonthName,
  parseNamedMonthDate, queryParam, trailingIdFromPath,
} from "./html";
import { failed, finish, guard } from "./result";

describe("normalizeText", () => {
  test("turns no-break spaces into spaces, collapses runs and trims, and keeps letters and case", () => {
    assert.equal(normalizeText("  1/16  fināls \n "), "1/16 fināls");
    assert.equal(normalizeText("Vāāāārti!  1:0"), "Vāāāārti! 1:0");
  });
});

describe("months and dates", () => {
  test("short and long month names are one table, with and without long vowels", () => {
    assert.deepEqual(["jūn", "jun", "jūnijs", "Jūl", "mai", "maijs", "dec", "decembris", "okt"].map(parseMonthName), [6, 6, 6, 7, 5, 5, 12, 12, 10]);
  });

  test("an unknown month is null", () => {
    assert.equal(parseMonthName("xyz"), null);
  });

  test("a real day becomes an ISO date and an impossible one is null", () => {
    assert.equal(makeIsoDate(2026, 4, 11), "2026-04-11");
    assert.equal(makeIsoDate(2026, 2, 31), null);
    assert.equal(makeIsoDate(2026, 13, 1), null);
  });

  test("a date with a trailing dot, as the squad pages write it, is read", () => {
    assert.equal(parseDottedDate("Dzimšanas datums: 08.03.2001."), "2001-03-08");
    assert.equal(parseDottedDate("18.05.2009"), "2009-05-18");
    assert.equal(parseDottedDate("27.02.2026 13:00"), "2026-02-27");
  });

  test("text without a date is null", () => {
    assert.equal(parseDottedDate("bez datuma"), null);
    assert.equal(parseDottedDate("31.02.2001."), null);
  });

  test("day, month name and year given separately", () => {
    assert.equal(parseNamedMonthDate("11", "apr", "2026"), "2026-04-11");
    assert.equal(parseNamedMonthDate("3", "jan", "2027"), "2027-01-03");
    assert.equal(parseNamedMonthDate("11", "xyz", "2026"), null);
    assert.equal(parseNamedMonthDate("", "apr", "2026"), null);
  });

  test("a time is read as HH:MM and no time is null", () => {
    assert.equal(parseHhMm("14:00"), "14:00");
    assert.equal(parseHhMm("9:05"), "09:05");
    assert.equal(parseHhMm("11 apr 2026 14:00"), "14:00");
    assert.equal(parseHhMm(""), null);
    assert.equal(parseHhMm("25:00"), null);
  });
});

describe("parseMinute", () => {
  test("a plain minute with the typographic or the straight quote", () => {
    assert.deepEqual(parseMinute("11’"), { kind: "minute", minute: 11, seconds: null, addedMinutes: null });
    assert.deepEqual(parseMinute("102'"), { kind: "minute", minute: 102, seconds: null, addedMinutes: null });
  });

  test("added time", () => {
    assert.deepEqual(parseMinute("90+3’"), { kind: "minute", minute: 90, seconds: null, addedMinutes: 3 });
  });

  test("futsal minute with seconds", () => {
    assert.deepEqual(parseMinute("18:44"), { kind: "minute", minute: 18, seconds: 44, addedMinutes: null });
  });

  test("a dash is an unknown minute, P is a shootout kick", () => {
    assert.deepEqual(parseMinute("-"), { kind: "unknown" });
    assert.deepEqual(parseMinute("P"), { kind: "shootout" });
  });

  test("anything else is unreadable", () => {
    assert.deepEqual(parseMinute("soon"), { kind: "unreadable" });
    assert.deepEqual(parseMinute("18:75"), { kind: "unreadable" });
    assert.deepEqual(parseMinute(""), { kind: "unreadable" });
  });
});

describe("numbers from links and text", () => {
  test("the number at the end of a link path", () => {
    assert.equal(trailingIdFromPath("/klubi/fk-piemers-1001/"), "1001");
    assert.equal(trailingIdFromPath("/speletaji/jans-paraugs-70001/?x=1"), "70001");
    assert.equal(trailingIdFromPath("/klubi/"), null);
    assert.equal(trailingIdFromPath(undefined), null);
  });

  test("a query parameter, or null", () => {
    assert.equal(queryParam("/klubi/fk-piemers-1001/?cid=5001", "cid"), "5001");
    assert.equal(queryParam("/klubi/fk-piemers-1001/", "cid"), null);
  });

  test("a count is a whole number only", () => {
    assert.equal(parseCount("1542"), 1542);
    assert.equal(parseCount("-"), null);
    assert.equal(parseCount(""), null);
  });
});

describe("loading and result helpers", () => {
  test("text without markup, or not text, is not HTML", () => {
    assert.equal(loadHtml("plain words"), null);
    assert.equal(loadHtml(undefined), null);
    assert.equal(loadHtml("<html><body><div>x</div></body></html>") === null, false);
  });

  test("a page end is the closing html tag, with a trailing comment allowed; a cut page has none", () => {
    assert.equal(hasPageEnd("<html><body></body></html>\n"), true);
    assert.equal(hasPageEnd("<html><body></body></html><!--0.0054-->"), true);
    assert.equal(hasPageEnd("<html><body><div>cut"), false);
  });

  test("finish gives ok without unread and partial with it", () => {
    assert.equal(finish(1, [], []).kind, "ok");
    assert.equal(finish(1, [{ code: "unknownRow", at: { part: "page", index: 0 }, detail: "x" }], []).kind, "partial");
  });

  test("guard turns a thrown error into failed instead of throwing", () => {
    const result = guard(() => {
      throw new TypeError("boom");
    });
    assert.deepEqual(result, failed("layoutUnknown", "unexpected error: TypeError: boom"));
  });
});

describe("the end of a page", () => {
  // The expression used before, which takes exponential time on some pages: kept here only to compare answers on small ones.
  const before = (html: string) => /<\/html>\s*(<!--[\s\S]*?-->\s*)*$/i.test(html);
  const pieces = ["</html>", "</HTML>", "<!--", "-->", " ", "\n", "\u00a0", "x", "-", ">", "<p>", "</htm"];

  test("is answered as before, on whole, cut off and commented pages", () => {
    const cases = [
      "<html></html>", "<html></html>\n<!-- 0.12 s -->\n", "<html></html><!-- a --> <!-- b -->\t", "<html><body><p>cut",
      "<html></html><!-- never closed", "<html></html><!-- <!-- nested --> ", "<html></html><!-- a --> b -->",
      "<html></html><!-- </html> -->", "<html><!-- </html> -->", "<html></html><!-->", "<html></html><!--->", "", "</html>x",
    ];
    // Every string of up to four of the pieces after a page: a few tens of thousands.
    let grown = [""];
    for (let length = 0; length < 4; length += 1) {
      grown = grown.flatMap((head) => pieces.map((piece) => head + piece));
      cases.push(...grown, ...grown.map((tail) => `<html></html>${tail}`));
    }
    const differing = cases.filter((html) => hasPageEnd(html) !== before(html));
    assert.deepEqual(differing.slice(0, 5), []);
  });

  test("is answered at once on a page with very many comments and something after them", () => {
    for (const html of [`<html></html>${"<!-- c -->".repeat(1000)}x`, `<html></html>${"<!---->".repeat(1000)}<!--`, "</html>".repeat(1000) + "x",
      "<!--".repeat(20000) + "</html><!--".repeat(1000)]) {
      const started = performance.now();
      hasPageEnd(html);
      assert.ok(performance.now() - started < 50, `${Math.round(performance.now() - started)} ms`);
    }
  });
});
