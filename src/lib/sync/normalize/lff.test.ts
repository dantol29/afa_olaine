import assert from "node:assert/strict";
import { describe, test } from "node:test";

import { readSyncFixture, TEAM, TEAM_PAGE_URL } from "../../../../test/sync-fixtures";
import type { ProtocolRead } from "../types";
import { parseLffFixtures, type LffFixturesPage } from "../parsers/lff/fixtures";
import { parseLffProtocol } from "../parsers/lff/protocol";
import { parseLffRoster } from "../parsers/lff/roster";
import { MAX_NAMED_UNREAD_CODES, unreadSummary, type ListParseResult, type Unread, type UnreadCode } from "../parsers/result";
import { lffProtocolRead, lffRosterRead, normalizeLffFixture, readLffList, statusFromMarks } from "./lff";

const read = (name: string) => parseLffFixtures(readSyncFixture(`lff/${name}`), TEAM, TEAM_PAGE_URL);

/** Another page of a paged list: the same rows under other game numbers. */
function otherPage(page: ListParseResult<LffFixturesPage>, prefix: string): ListParseResult<LffFixturesPage> {
  assert.ok(page.kind === "partial");
  return { ...page, data: { ...page.data, fixtures: page.data.fixtures.map((fixture) => ({ ...fixture, externalId: `${prefix}${fixture.externalId}` })) } };
}

describe("known result marks", () => {
  test("«Pārcelts» is postponed, «tehn.» technical, anything else unknown", () => {
    assert.equal(statusFromMarks([]), "normal");
    assert.equal(statusFromMarks(["Pārcelts", "Pārcelts"]), "postponed");
    assert.equal(statusFromMarks(["TEHN."]), "technical");
    assert.equal(statusFromMarks(["Atcelts"]), null);
    assert.equal(statusFromMarks(["Pārcelts", "tehn."]), null);
  });

  test("their «unknown mark» entries are dropped; other losses of the page still make the list partial", () => {
    const page = read("team-result-marks.html");
    const reading = readLffList(page, []);
    assert.ok(reading.kind === "read");
    assert.equal(reading.list, "partial");
    assert.ok(reading.problems.every((problem) => !problem.includes("lapošana")));
    const games = reading.fixtures.map((fixture) => normalizeLffFixture(fixture, 101, { kind: "skipped" }));
    assert.deepEqual(games.map((game) => [game.externalId, game.status]), [["7601", "technical"], ["7602", "postponed"], ["7603", "normal"]]);
  });

  test("a row with no mark whose protocol holds only a committee decision is technical; a mark or a real protocol is left as is", () => {
    const page = read("team-result-marks.html");
    const reading = readLffList(page, []);
    assert.ok(reading.kind === "read");
    const [marked, , plain] = reading.fixtures;
    const protocol = (decisionText: string | null): ProtocolRead => ({
      kind: "read", protocol: { events: null, lineups: null, coaches: [], referees: [], attendance: null, extraTime: false, decisionText },
    });
    assert.equal(normalizeLffFixture(plain, 101, protocol("LFF DK Lēmums Nr. 26/-01")).status, "technical");
    assert.equal(normalizeLffFixture(plain, 101, protocol(null)).status, "normal");
    assert.equal(normalizeLffFixture(plain, 101, { kind: "unread", reason: "x" }).status, "normal");
    assert.equal(normalizeLffFixture(marked, 101, protocol("LFF DK Lēmums Nr. 26/-01")).status, "technical");
  });

  test("a page whose only unread entries are known marks is a full list", () => {
    const page = read("team-result-marks.html");
    assert.ok(page.kind === "partial");
    const marksOnly = { ...page, unread: page.unread.filter((entry) => entry.code === "unknownResultMark") };
    assert.equal((readLffList(marksOnly, []) as { list: string }).list, "full");
  });
});

describe("the run's text for unread entries", () => {
  const unread = (code: UnreadCode, detail = "invented page text"): Unread => ({ code, at: { part: "fixtures", index: 0 }, detail });

  test("the count and each code once, never anything of the page", () => {
    const text = unreadSummary([unread("unknownRow"), unread("unknownResultMark"), unread("unknownRow")]);
    assert.equal(text, "3 nenolasīti ieraksti (unknownResultMark, unknownRow)");
  });

  test("the list of codes is capped", () => {
    const codes: UnreadCode[] = ["rowWithoutDate", "rowWithoutClubs", "unknownEventClass", "unreadableMinute", "unreadableScore", "unknownResultMark", "unknownRow"];
    const text = unreadSummary(codes.map((code) => unread(code)));
    assert.equal(text.split(", ").length, MAX_NAMED_UNREAD_CODES + 1);
    assert.ok(text.endsWith(", …)"));
  });

  test("a page with lost entries names their codes in the connection's problems", () => {
    const reading = readLffList(read("team-result-marks.html"), []);
    assert.ok(reading.kind === "read");
    assert.ok(reading.problems.some((problem) => /^lapa 1: \d+ nenolasīti ieraksti \([A-Za-z, ]+\)$/.test(problem)), reading.problems.join("; "));
  });
});

describe("the games list of a connection", () => {
  test("an empty list is a read error, never «no games» (nothing may disappear from it)", () => {
    assert.deepEqual(readLffList(read("team-empty.html"), []), { kind: "error", error: "lapa 1: emptyListUnconfirmed" });
    // A parser answer of "no games", on the first or a later page, is an error too.
    assert.deepEqual(readLffList({ kind: "noGames", notes: [] }, []), { kind: "error", error: "lapa 1: saraksts tukšs" });
    assert.deepEqual(readLffList(read("team-paged.html"), [{ kind: "noGames", notes: [] }]), { kind: "error", error: "lapa 2: saraksts tukšs" });
  });

  test("another stage's page is an error", () => {
    const reading = readLffList(read("team-other-stage.html"), []);
    assert.equal(reading.kind, "error");
  });

  test("a paged list is full only when every page was read", () => {
    const first = read("team-paged.html");
    const all = readLffList(first, [otherPage(first, "2"), otherPage(first, "3")]);
    assert.ok(all.kind === "read");
    assert.equal(all.list, "full");
    assert.equal(all.fixtures.length, 3 * (first.kind === "partial" ? first.data.fixtures.length : 0));

    const missingPage = readLffList(first, [otherPage(first, "2")]);
    assert.equal(missingPage.kind === "read" && missingPage.list, "partial");
    assert.equal(readLffList(first, []).kind === "read" && (readLffList(first, []) as { list: string }).list, "partial");

    const failedPage = readLffList(first, [otherPage(first, "2"), { kind: "failed", reason: "layoutUnknown", detail: "x" }]);
    assert.deepEqual(failedPage, { kind: "error", error: "lapa 3: layoutUnknown" });
  });

  test("a whole page given again instead of the next one makes the list partial", () => {
    const first = read("team-paged.html");
    assert.ok(first.kind === "partial");
    for (const numberless of [false, true]) {
      const page = !numberless ? first : { ...first, data: { ...first.data, fixtures: first.data.fixtures.map((fixture) => ({ ...fixture, externalId: null })) } };
      const reading = readLffList(page, [page, otherPage(first, "3")]);
      assert.ok(reading.kind === "read");
      assert.equal(reading.list, "partial");
      assert.equal(reading.fixtures.length, 2 * first.data.fixtures.length);
      assert.deepEqual(reading.problems, ["lapa 2: atkārtota cita lapa"]);
    }
  });

  test("one identical row repeated on another page is ignored: the list stays full", () => {
    const first = read("team-paged.html");
    const second = otherPage(first, "2");
    assert.ok(first.kind === "partial" && second.kind === "partial");
    const overlap = { ...second, data: { ...second.data, fixtures: [...second.data.fixtures, { ...first.data.fixtures[0], sequence: 99 }] } };
    const reading = readLffList(first, [overlap, otherPage(first, "3")]);
    assert.ok(reading.kind === "read");
    assert.deepEqual([reading.list, reading.problems, reading.fixtures.length], ["full", [], 3 * first.data.fixtures.length]);
  });

  test("an identical row twice on one page: one row with a game number, both without; the list stays full", () => {
    const page = read("team-same-row-twice.html");
    assert.ok(page.kind === "ok");
    for (const [externalId, rows] of [[page.data.fixtures[0].externalId, 1], [null, 2]] as const) {
      const fixtures = page.data.fixtures.map((fixture) => ({ ...fixture, externalId }));
      const reading = readLffList({ ...page, data: { ...page.data, fixtures } }, []);
      assert.ok(reading.kind === "read");
      assert.deepEqual([reading.list, reading.problems, reading.fixtures.length], ["full", [], rows]);
    }
  });

  test("one number with different data keeps its first row and makes the list partial; numberless rows that differ both stay", () => {
    const page = read("team-same-row-twice.html");
    assert.ok(page.kind === "ok");
    const [row, again] = page.data.fixtures;
    const changed = { ...again, venueText: "Cita halle" };
    const numbered = readLffList({ ...page, data: { ...page.data, fixtures: [row, changed] } }, []);
    assert.ok(numbered.kind === "read");
    assert.deepEqual([numbered.list, numbered.problems, numbered.fixtures], ["partial", [`atkārtots numurs ${row.externalId}`], [row]]);
    const numberless = readLffList({ ...page, data: { ...page.data, fixtures: [row, changed].map((fixture) => ({ ...fixture, externalId: null })) } }, []);
    assert.ok(numberless.kind === "read");
    assert.deepEqual([numberless.list, numberless.fixtures.length], ["full", 2]);
  });
});

describe("the protocol page", () => {
  const EXPECT = { cid: "5001", homeClubId: "1001", awayClubId: "2001", date: "2026-04-11" };

  test("event kinds become the kinds of game_events; an own goal stays on the side it counts for", () => {
    const protocol = lffProtocolRead(parseLffProtocol(readSyncFixture("lff/protocol-full.html"), EXPECT));
    assert.ok(protocol.kind === "read");
    const kinds = new Set(protocol.protocol.events!.map((event) => event.kind));
    for (const kind of kinds) assert.ok(["goal", "penalty_goal", "penalty_goal_10m", "own_goal", "missed_penalty", "yellow", "second_yellow", "red", "substitution"].includes(kind));
    assert.ok(kinds.has("own_goal") && kinds.has("substitution"));
    assert.ok(protocol.protocol.lineups!.some((row) => row.side === "home") && protocol.protocol.lineups!.some((row) => row.side === "away"));
  });

  test("a partial or foreign protocol page is «unread», not a protocol", () => {
    const foreign = lffProtocolRead(parseLffProtocol(readSyncFixture("lff/protocol-other-cid.html"), EXPECT));
    assert.equal(foreign.kind, "unread");
    const lossy = lffProtocolRead(parseLffProtocol(readSyncFixture("lff/protocol-unknown-event.html"), EXPECT));
    assert.equal(lossy.kind, "unread");
  });
});

describe("the roster tab", () => {
  test("group headings become the club's positions (an unknown heading — none); a lost birthdate makes it incomplete", () => {
    const roster = lffRosterRead(parseLffRoster(readSyncFixture("lff/team-roster.html"), TEAM));
    assert.ok(roster);
    assert.equal(roster.complete, false);
    assert.deepEqual(roster.rows.map((row) => row.position), ["Vārtsargs", "Aizsargs", null, null]);
  });
});
