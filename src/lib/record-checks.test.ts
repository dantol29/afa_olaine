import assert from "node:assert/strict";
import { describe, test } from "node:test";

import { parseChampionshipInput } from "@/lib/admin-input/championships";
import { articleFieldProblems, eventFieldProblems, regulationProblems } from "@/lib/record-checks";
import { charsLeftText, isIsoDate, lastAllowedEndDate, textLength } from "@/lib/record-limits";
import { formData } from "../../test/form";

const ARTICLE = { title: "Uzvara", excerpt: "Īss ievads", date: "2026-10-14" };
const EVENT = { title: "Nometne", date: "2026-02-28", startTime: "10:00", endDate: null, endTime: "16:00", location: "Stadions" };
const chars = (count: number) => "ā".repeat(count);

describe("article checks", () => {
  test("title up to 100 and excerpt up to 250 characters", () => {
    assert.deepEqual(articleFieldProblems({ ...ARTICLE, title: chars(100), excerpt: chars(250) }), []);
    assert.equal(articleFieldProblems({ ...ARTICLE, title: chars(101) }).length, 1);
    assert.equal(articleFieldProblems({ ...ARTICLE, excerpt: chars(251) }).length, 1);
    assert.deepEqual(articleFieldProblems({ ...ARTICLE, title: chars(101), excerpt: chars(251), date: "x" }).map((problem) => problem.kind), ["title-length", "excerpt-length", "date"]);
  });

  test("the date is a real YYYY-MM-DD date", () => {
    for (const date of ["2026-02-30", "12.12.2026", "2026-13-01", "2026-1-5", ""]) {
      assert.equal(articleFieldProblems({ ...ARTICLE, date }).length, 1, date);
    }
    assert.deepEqual(articleFieldProblems({ ...ARTICLE, date: "2028-02-29" }), []);
  });
});

describe("event checks", () => {
  test("title up to 100 and place up to 200 characters", () => {
    assert.deepEqual(eventFieldProblems({ ...EVENT, title: chars(100), location: chars(200) }), []);
    assert.equal(eventFieldProblems({ ...EVENT, title: chars(101) }).length, 1);
    assert.equal(eventFieldProblems({ ...EVENT, location: chars(201) }).length, 1);
  });

  test("a real start date and HH:MM times, of an event of several days too", () => {
    assert.equal(eventFieldProblems({ ...EVENT, date: "2026-13-01" }).length, 1);
    assert.equal(eventFieldProblems({ ...EVENT, date: "2026-02-30", endDate: "2026-03-02" }).length, 1);
    for (const time of ["25:00", "9:00", "10:60", "abc"]) {
      assert.equal(eventFieldProblems({ ...EVENT, startTime: time, endDate: "2026-03-02" }).length, 1, time);
      assert.equal(eventFieldProblems({ ...EVENT, endTime: time, endDate: "2026-03-02" }).length, 1, time);
    }
    assert.equal(eventFieldProblems({ ...EVENT, endDate: "2026-02-30" }).length, 1);
  });

  test("ends no later than the same date a year on", () => {
    const ending = (date: string, endDate: string) => eventFieldProblems({ ...EVENT, date, endDate });
    assert.deepEqual(ending("2026-02-28", "2027-02-28"), []);
    assert.equal(ending("2026-02-28", "2027-03-01").length, 1);
    assert.deepEqual(ending("2028-02-29", "2029-02-28"), []);
    assert.equal(ending("2028-02-29", "2029-03-01").length, 1);
    assert.deepEqual(ending("2026-12-12", "9999-12-31").map((problem) => problem.kind), ["over-a-year"]);
  });
});

test("a championship's regulation has the limits of a game", () => {
  assert.deepEqual(regulationProblems(6, 120), []);
  assert.deepEqual(regulationProblems(null, null), []);
  assert.equal(regulationProblems(7, 45).length, 1);
  assert.equal(regulationProblems(2, 121).length, 1);
});

test("characters are counted as saved: without outer spaces, a new line once", () => {
  assert.equal(textLength("  ab  "), 2);
  assert.equal(textLength("a\r\nb"), 3);
  assert.equal(textLength("a\nb"), 3);
});

test("the counter says how many are left or how many too many", () => {
  assert.equal(charsLeftText("", 100), "Atlikušas 100 zīmes");
  assert.equal(charsLeftText("a".repeat(79), 100), "Atlikusi 21 zīme");
  assert.equal(charsLeftText("a".repeat(89), 100), "Atlikušas 11 zīmes");
  assert.equal(charsLeftText("a".repeat(100), 100), "Atlikušas 0 zīmes");
  assert.equal(charsLeftText("a".repeat(101), 100), "Par 1 zīmi par garu");
  assert.equal(charsLeftText("a".repeat(105), 100), "Par 5 zīmēm par garu");
});

test("date helpers", () => {
  assert.equal(isIsoDate("2026-12-13"), true);
  assert.equal(isIsoDate("2026-00-13"), false);
  assert.equal(lastAllowedEndDate("2028-02-29"), "2029-02-28");
  assert.equal(lastAllowedEndDate("2027-02-28"), "2028-02-28");
});

test("a championship is saved with 6 periods of 120 minutes, not with more", () => {
  const parse = (periods: string, periodMinutes: string) => parseChampionshipInput(formData({ name: "Līga", seasonId: "1", periods, periodMinutes }));
  assert.equal(parse("6", "120").error, undefined);
  assert.match(parse("7", "45").error ?? "", /ne vairāk kā 6/);
  assert.match(parse("2", "121").error ?? "", /120/);
});
