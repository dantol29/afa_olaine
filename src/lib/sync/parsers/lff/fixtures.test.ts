import assert from "node:assert/strict";
import { describe, test } from "node:test";

import { readSyncFixture, TEAM, TEAM_PAGE_URL } from "../../../../../test/sync-fixtures";
import { parseLffFixtures, type LffFixture } from "./fixtures";
import { parseLffRoster } from "./roster";
import type { ListParseResult } from "../result";
import type { LffFixturesPage } from "./fixtures";

const read = (name: string) => parseLffFixtures(readSyncFixture(`lff/${name}`), TEAM, TEAM_PAGE_URL);

function dataOf(result: ListParseResult<LffFixturesPage>): LffFixturesPage {
  assert.ok(result.kind === "ok" || result.kind === "partial", `expected ok or partial, got ${result.kind}`);
  return result.data;
}

const line = (fixture: LffFixture) =>
  `${fixture.date} ${fixture.time ?? "--:--"} ${fixture.home.name} - ${fixture.away.name} ${fixture.score ? `${fixture.score.home}:${fixture.score.away}` : "-"}`;

describe("parseLffFixtures on a team page whose games tab is not the first", () => {
  const result = read("team-two-tabs.html");

  test("reads only the games tab, in page order, without the rows of the standings and of other tabs", () => {
    assert.equal(result.kind, "ok");
    assert.deepEqual(dataOf(result).fixtures.map(line), [
      "2026-04-11 14:00 FK Piemērs - Paraugs United 3:0",
      "2026-04-18 16:30 SK Izdomājums - FK Piemērs 1:1",
      "2026-05-02 12:00 FK Piemērs - Mākslas FK 12:1",
      "2026-05-23 --:-- FK Izlase Demo - FK Piemērs -",
      "2026-06-06 18:00 FK Piemērs - Paraugs United -",
    ]);
  });

  test("returns the full row of a played game: ids, round, venue, logo and protocol link", () => {
    assert.deepEqual(dataOf(result).fixtures[0], {
      sequence: 0,
      externalId: "7001",
      date: "2026-04-11",
      time: "14:00",
      competitionText: "Parauga līga 2026 1. posma A grupa, 1. kārta",
      roundText: "1. kārta",
      home: { name: "FK Piemērs", clubId: "1001", logoUrl: "https://lff.lv/files/images_comet/xx/0/_resized/sample_110_110_wg.png" },
      away: { name: "Paraugs United", clubId: "2001", logoUrl: "https://lff.lv/files/images_comet/xx/0/_resized/sample_110_110_wg.png" },
      venueText: "Parauga stadions",
      score: { home: 3, away: 0 },
      shootoutScore: null,
      resultMarks: [],
      protocolUrl: "https://lff.lv/speles/game-7001/",
    });
  });

  test("a double-digit score is read as a number", () => {
    assert.deepEqual(dataOf(result).fixtures[2].score, { home: 12, away: 1 });
  });

  test("future games have no score and no protocol link", () => {
    const [future] = dataOf(result).fixtures.slice(3);
    assert.equal(future.score, null);
    assert.equal(future.protocolUrl, null);
    assert.deepEqual(future.resultMarks, []);
  });

  test("a game without time or without venue is kept, with null and a note each", () => {
    const { fixtures } = dataOf(result);
    assert.equal(fixtures[3].time, null);
    assert.equal(fixtures[4].venueText, null);
    assert.deepEqual((result as { notes: unknown }).notes, [
      { code: "noTime", at: { part: "fixtures", index: 3 } },
      { code: "noVenue", at: { part: "fixtures", index: 4 } },
    ]);
  });
});

describe("parseLffFixtures on rows that repeat or are not understood", () => {
  test("two identical rows with one data-id stay two rows and the second is noted as a duplicate", () => {
    const result = read("team-same-row-twice.html");
    assert.equal(result.kind, "ok");
    assert.equal(dataOf(result).fixtures.length, 2);
    assert.deepEqual(dataOf(result).fixtures.map((fixture) => fixture.sequence), [0, 1]);
    assert.deepEqual((result as { notes: unknown }).notes, [{ code: "duplicateExternalId", at: { part: "fixtures", index: 1 }, detail: "data-id 7101" }]);
  });

  test("a row with an unknown month is reported and the other row is still read: partial", () => {
    const result = read("team-unknown-row.html");
    assert.equal(result.kind, "partial");
    assert.deepEqual(dataOf(result).fixtures.map(line), ["2026-04-18 14:00 SK Izdomājums - FK Piemērs -"]);
    assert.deepEqual((result as { unread: unknown }).unread, [
      { code: "rowWithoutDate", at: { part: "fixtures", index: 0 }, detail: "day, month or year of .date is missing or unknown" },
    ]);
  });

  test("an unknown row inside the known block is reported and both games are still read: partial", () => {
    const result = read("team-unknown-shell-row.html");
    assert.equal(result.kind, "partial");
    assert.equal(dataOf(result).fixtures.length, 2);
    assert.deepEqual((result as { unread: unknown }).unread, [{ code: "unknownRow", at: { part: "fixtures", index: 1 }, detail: 'class="tr banner"' }]);
  });

  test("a result with text instead of numbers keeps the row without a score and lists the marks: partial", () => {
    const result = read("team-result-marks.html");
    assert.equal(result.kind, "partial");
    const { fixtures } = dataOf(result);
    assert.deepEqual(fixtures.map((fixture) => fixture.score), [null, null, null]);
    assert.deepEqual(fixtures.map((fixture) => fixture.resultMarks), [["tehn.", "tehn."], ["Pārcelts", "Pārcelts"], []]);
    const codes = (result as { unread: { code: string; at: { index: number } }[] }).unread.map((item) => `${item.code}@${item.at.index}`);
    assert.deepEqual(codes, ["unknownResultMark@0", "unknownResultMark@0", "unknownResultMark@1", "unknownResultMark@1", "unreadableScore@2"]);
  });

  test("a row of two other clubs stays in the list with a note; a competition text without a comma has no round", () => {
    const result = read("team-foreign-row.html");
    assert.equal(result.kind, "ok");
    assert.equal(dataOf(result).fixtures.length, 1);
    assert.deepEqual((result as { notes: unknown }).notes, [
      { code: "roundTextUnsplit", at: { part: "fixtures", index: 0 } },
      { code: "rowWithoutOurClub", at: { part: "fixtures", index: 0 } },
    ]);
    assert.equal(dataOf(result).fixtures[0].roundText, null);
  });
});

describe("parseLffFixtures refuses pages that are not the expected one", () => {
  test("a games block with no rows is an unconfirmed empty list, not «no games»", () => {
    const result = read("team-empty.html");
    assert.equal(result.kind, "failed");
    assert.equal(result.kind === "failed" && result.reason, "emptyListUnconfirmed");
  });

  test("the page of another stage is notThisPage with both numbers", () => {
    assert.deepEqual(read("team-other-stage.html"), {
      kind: "notThisPage",
      expected: { cid: "5001", clubId: "1001" },
      found: { cid: "5002", clubId: "1001" },
    });
  });

  test("the right stage with the squad of another club is notThisPage", () => {
    assert.deepEqual(read("team-other-club.html"), {
      kind: "notThisPage",
      expected: { cid: "5001", clubId: "1001" },
      found: { cid: "5001", clubId: "1002" },
    });
  });

  test("a games block that belongs to another stage is notThisPage", () => {
    assert.deepEqual(read("team-fixtures-of-other-stage.html"), {
      kind: "notThisPage",
      expected: { cid: "5001", clubId: "1001" },
      found: { cid: "5002", clubId: "1001" },
    });
  });

  test("a tournament page with repeated rows in hidden tabs is notThisPage, nothing is read from it", () => {
    assert.deepEqual(read("competition-page.html"), {
      kind: "notThisPage",
      expected: { cid: "5001", clubId: "1001" },
      found: { cid: "5001", clubId: null },
    });
  });

  test("a page with the stage number of a different expectation is notThisPage", () => {
    const result = parseLffFixtures(readSyncFixture("lff/team-two-tabs.html"), { cid: "5099", clubId: "1001" }, TEAM_PAGE_URL);
    assert.equal(result.kind, "notThisPage");
  });

  test("text that is not HTML is failed notHtml", () => {
    const result = parseLffFixtures("just some words", TEAM, TEAM_PAGE_URL);
    assert.equal(result.kind === "failed" && result.reason, "notHtml");
  });

  test("an HTML page without the stage marker is failed layoutUnknown", () => {
    const result = parseLffFixtures("<html><body><div>hello</div></body></html>", TEAM, TEAM_PAGE_URL);
    assert.equal(result.kind === "failed" && result.reason, "layoutUnknown");
  });

  test("a team page of the 2017 cup kind (no squad tab) is still read", () => {
    const result = read("team-fixtures-only.html");
    assert.equal(result.kind, "ok");
    assert.equal(dataOf(result).fixtures.length, 2);
  });
});

describe("parseLffFixtures on a game decided by a shootout", () => {
  const result = read("team-shootout-row.html");

  test("the score is the game score and the shootout result is read apart (2:2, not 21:22)", () => {
    const [shootout] = dataOf(result).fixtures;
    assert.deepEqual(shootout.score, { home: 2, away: 2 });
    assert.deepEqual(shootout.shootoutScore, { home: 1, away: 2 });
  });

  test("a result cell holding «1» and a stray <b> element has score null and both problems reported: partial", () => {
    assert.equal(result.kind, "partial");
    assert.deepEqual((result as { unread: unknown }).unread, [
      { code: "unknownResultMark", at: { part: "fixtures", index: 1 }, detail: "mark of 2 characters" },
      { code: "unknownResultMark", at: { part: "fixtures", index: 1 }, detail: "1 unexpected elements in .result" },
    ]);
    assert.equal(dataOf(result).fixtures[1].shootoutScore, null);
    assert.equal(dataOf(result).fixtures[1].score, null);
  });
});

describe("parseLffFixtures on a paged games tab", () => {
  const result = read("team-paged.html");

  test("a paging block makes the result partial, so a missing game on page 1 is never taken as vanished", () => {
    assert.equal(result.kind, "partial");
    assert.deepEqual((result as { unread: unknown }).unread, [{ code: "unknownRow", at: { part: "fixtures", index: 2 }, detail: "more pages: 2" }]);
    assert.equal(dataOf(result).fixtures.length, 2);
  });

  test("the other pages are exposed as absolute links in page order, without repeats", () => {
    assert.deepEqual(dataOf(result).otherPages, [
      "https://lff.lv/klubi/fk-piem-rs-1001/?cid=5001&pg=2&tab=fixtures",
      "https://lff.lv/klubi/fk-piem-rs-1001/?cid=5001&pg=3&tab=fixtures",
    ]);
  });

  test("a list on one page has no other pages", () => {
    assert.deepEqual(dataOf(read("team-two-tabs.html")).otherPages, []);
  });

  test("the roster of a paged team page is unaffected", () => {
    assert.equal(parseLffRoster(readSyncFixture("lff/team-paged.html"), TEAM).kind, "ok");
  });
});

describe("parseLffFixtures on a page cut off in the middle", () => {
  test("a page cut before its last row is failed layoutUnknown, not a shorter ok list", () => {
    const html = readSyncFixture("lff/team-two-tabs.html");
    const cut = html.slice(0, html.indexOf('<div class="tr match even" data-id="7004"'));
    const result = parseLffFixtures(cut, TEAM, TEAM_PAGE_URL);
    assert.equal(result.kind === "failed" && result.reason, "layoutUnknown");
  });
});

describe("parseLffFixtures on a page without a players list", () => {
  test("none of the rows belongs to the expected club: notThisPage", () => {
    const result = parseLffFixtures(readSyncFixture("lff/team-fixtures-only.html"), { cid: "5001", clubId: "1999" }, TEAM_PAGE_URL);
    assert.deepEqual(result, { kind: "notThisPage", expected: { cid: "5001", clubId: "1999" }, found: { cid: "5001", clubId: null } });
  });
});

describe("parseLffFixtures on paging blocks that are hard to read", () => {
  const html = readSyncFixture("lff/team-paged.html");
  const pagingOf = (replacement: string) => html.replace(/<div class="paging centered">[\s\S]*?<\/div><\/div>/, replacement);

  test("page numbers without readable pg= links still make the result partial, with no other pages listed", () => {
    const result = parseLffFixtures(pagingOf('<div class="paging"><div class="links"><span class="selectedPage">1</span> <a href="#">2</a></div></div>'), TEAM, TEAM_PAGE_URL);
    assert.equal(result.kind, "partial");
    assert.deepEqual(dataOf(result).otherPages, []);
    assert.deepEqual((result as { unread: unknown }).unread, [{ code: "unknownRow", at: { part: "fixtures", index: 2 }, detail: "more pages: 1" }]);
  });

  test("the current page is not listed among the other pages", () => {
    const result = parseLffFixtures(pagingOf('<div class="paging"><div class="links"><span class="selectedPage">2</span> <a href="/klubi/fk-piem-rs-1001/?cid=5001&amp;pg=1&amp;tab=fixtures">1</a> <a href="/klubi/fk-piem-rs-1001/?cid=5001&amp;pg=2&amp;tab=fixtures">2</a></div></div>'), TEAM, TEAM_PAGE_URL);
    assert.deepEqual(dataOf(result).otherPages, ["https://lff.lv/klubi/fk-piem-rs-1001/?cid=5001&pg=1&tab=fixtures"]);
  });

  test("links to another stage are not listed", () => {
    const result = parseLffFixtures(pagingOf('<div class="paging"><div class="links"><span class="selectedPage">1</span> <a href="/klubi/fk-piem-rs-1001/?cid=5002&amp;pg=2&amp;tab=fixtures">2</a></div></div>'), TEAM, TEAM_PAGE_URL);
    assert.equal(result.kind, "partial");
    assert.deepEqual(dataOf(result).otherPages, []);
  });
});
