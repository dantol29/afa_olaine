import assert from "node:assert/strict";
import { describe, test } from "node:test";

import { readSyncFixture } from "../../../../../test/sync-fixtures";
import { parseLffProtocol, type LffEvent, type LffProtocol, type LffProtocolExpectation } from "./protocol";
import type { Note, ParseResult, Unread } from "../result";

const EXPECT: LffProtocolExpectation = { cid: "5001", homeClubId: "1001", awayClubId: "2001", date: "2026-04-11" };
const read = (name: string, expect: LffProtocolExpectation = EXPECT) => parseLffProtocol(readSyncFixture(`lff/${name}`), expect);

function dataOf(result: ParseResult<LffProtocol>): LffProtocol {
  assert.ok(result.kind === "ok" || result.kind === "partial", `expected ok or partial, got ${result.kind}`);
  return result.data;
}
const notesOf = (result: ParseResult<LffProtocol>): Note[] => (result.kind === "ok" || result.kind === "partial" ? result.notes : []);
const unreadOf = (result: ParseResult<LffProtocol>): Unread[] => (result.kind === "partial" ? result.unread : []);
const eventsOf = (result: ParseResult<LffProtocol>): LffEvent[] => dataOf(result).events ?? [];
const brief = (event: LffEvent) => `${event.kind} ${event.side ?? "?"} ${event.minuteText} ${event.player?.name ?? "-"}`;

describe("parseLffProtocol on a full protocol", () => {
  const result = read("protocol-full.html");
  const data = dataOf(result);

  test("is ok with no notes", () => {
    assert.equal(result.kind, "ok");
    assert.deepEqual(notesOf(result), []);
  });

  test("reads the header: date, time, venue with city, attendance, competition and round, clubs, score", () => {
    assert.deepEqual(
      [data.cid, data.date, data.time, data.venueText, data.attendance, data.competitionText, data.roundText, data.score],
      ["5001", "2026-04-11", "14:00", "Parauga stadions, Paraugpilsēta", 120, "Parauga līga 2026 1. posma A grupa", "1. kārta", { home: 3, away: 1 }],
    );
    assert.deepEqual([data.home.name, data.home.clubId, data.away.name, data.away.clubId], ["FK Piemērs", "1001", "Paraugs United", "2001"]);
    assert.equal(data.shootout, null);
    assert.equal(data.extraTime, false);
  });

  test("shows all four referee lines with their roles, the inspector included", () => {
    assert.deepEqual(data.referees.map((referee) => `${referee.roleText}: ${referee.name}`), [
      "Galvenais tiesnesis: Gunārs Spriedums",
      "1 tiesneša asistents: Imants Karodziņš",
      "2 tiesneša asistents: Jēkabs Līnija",
      "Tiesnešu inspektors: Ēvalds Novērotājs",
    ]);
  });

  test("lists the events in feed order, with the separators left out", () => {
    assert.deepEqual(eventsOf(result).map(brief), [
      "goal home 11’ Jānis Paraugs",
      "yellow away 19’ Dainis Melnraksts",
      "penaltyGoal home 26’ Mārtiņš Demo",
      "ownGoal home 30’ Viktors Piezīme",
      "missedPenalty away 33’ Valdis Teorētiskais",
      "yellow home - Artūrs Imitācija",
      "substitution home 46’ Nils Paraugnieks",
      "goal away 52’ Zigmārs Konspekts",
      "yellow away 60’ Raimonds Shēma",
      "secondYellow away 77’ Raimonds Shēma",
      "red home 80’ Oskars Maketa",
    ]);
  });

  test("a goal has its scorer, the assist with the id from the link, and the running score", () => {
    assert.deepEqual(eventsOf(result)[0], {
      sequence: 1, kind: "goal", side: "home", minute: 11, seconds: null, addedMinutes: null, minuteText: "11’",
      player: { name: "Jānis Paraugs", personId: null },
      secondPlayer: { name: "Pēteris Izdomātais", personId: "70002" },
      runningScore: { home: 1, away: 0 }, penaltyDistanceText: null,
    });
  });

  test("an own goal of an away player counts for the home side, as the running score confirms", () => {
    assert.deepEqual(eventsOf(result)[3], {
      sequence: 4, kind: "ownGoal", side: "home", minute: 30, seconds: null, addedMinutes: null, minuteText: "30’",
      player: { name: "Viktors Piezīme", personId: null }, secondPlayer: null,
      runningScore: { home: 3, away: 0 }, penaltyDistanceText: null,
    });
  });

  test("a missed penalty has the side of the lineup that holds the player", () => {
    assert.deepEqual(eventsOf(result)[4], {
      sequence: 5, kind: "missedPenalty", side: "away", minute: 33, seconds: null, addedMinutes: null, minuteText: "33’",
      player: { name: "Valdis Teorētiskais", personId: null }, secondPlayer: null, runningScore: null, penaltyDistanceText: null,
    });
  });

  test("a substitution names the player who came on as player and the one who went off as secondPlayer", () => {
    assert.deepEqual(eventsOf(result)[6], {
      sequence: 9, kind: "substitution", side: "home", minute: 46, seconds: null, addedMinutes: null, minuteText: "46’",
      player: { name: "Nils Paraugnieks", personId: null }, secondPlayer: { name: "Roberts Skice", personId: null },
      runningScore: null, penaltyDistanceText: null,
    });
  });

  test("an unknown minute («-») is null in numbers and kept in the text, and the event is not unread", () => {
    const event = eventsOf(result)[5];
    assert.deepEqual([event.minute, event.minuteText], [null, "-"]);
  });

  test("a yellow and then a second yellow of one player are two events and there is no separate red", () => {
    const kinds = eventsOf(result).filter((event) => event.player?.name === "Raimonds Shēma").map((event) => event.kind);
    assert.deepEqual(kinds, ["yellow", "secondYellow"]);
  });

  test("goals in the feed add up to the score", () => {
    const goals = { home: 0, away: 0 };
    for (const event of eventsOf(result)) if (["goal", "penaltyGoal", "ownGoal"].includes(event.kind) && event.side) goals[event.side] += 1;
    assert.deepEqual(goals, data.score);
  });

  test("lineups: no phantom rows for the empty cells of the shorter squad", () => {
    assert.equal(data.lineups?.home.length, 9);
    assert.equal(data.lineups?.away.length, 7);
  });

  test("lineups: captain and goalkeeper marks become flags and leave the name; starters and bench are told apart", () => {
    const keeper = data.lineups?.home[0];
    assert.deepEqual(
      [keeper?.person.name, keeper?.isCaptain, keeper?.isGoalkeeper, keeper?.isStarter, keeper?.number],
      ["Edgars Modelis", true, true, true, 1],
    );
    assert.deepEqual(data.lineups?.away[0].isCaptain, false);
    assert.deepEqual(data.lineups?.away[0].isGoalkeeper, true);
    assert.deepEqual(data.lineups?.home.slice(7).map((row) => [row.person.name, row.isStarter]), [["Nils Paraugnieks", false], ["Ivars Attēlis", false]]);
  });

  test("lineups: a name given as a link has the person id, and the row keeps its event classes", () => {
    const linked = data.lineups?.home.find((row) => row.person.name === "Pēteris Izdomātais");
    assert.equal(linked?.person.personId, "70002");
    assert.deepEqual(data.lineups?.away.find((row) => row.person.name === "Raimonds Shēma")?.rowEventClasses, ["yellow", "second_yellow"]);
  });

  test("coaches come with the role from the heading row above them", () => {
    assert.deepEqual(data.coaches, {
      home: [{ sequence: 12, name: "Ansis Treneris", roleText: "Galvenais treneris" }],
      away: [{ sequence: 12, name: "Bruno Mentors", roleText: "Galvenais treneris" }],
    });
  });
});

describe("parseLffProtocol on futsal with extra time", () => {
  const expect = { cid: "5002", homeClubId: "1001", awayClubId: "2001" };
  const result = read("protocol-futsal-et.html", expect);

  test("events after the end of the second half mark extra time", () => {
    assert.equal(result.kind, "ok");
    assert.equal(dataOf(result).extraTime, true);
  });

  test("minutes with seconds are split into minute and seconds", () => {
    assert.deepEqual(eventsOf(result).map((event) => [event.minute, event.seconds, event.minuteText]), [
      [5, 12, "5:12"], [18, 44, "18:44"], [33, 10, "33:10"], [39, 55, "39:55"], [45, 30, "45:30"],
    ]);
  });

  test("a «(6m)» penalty is a penalty goal with the distance text kept", () => {
    const penalty = eventsOf(result)[1];
    assert.deepEqual([penalty.kind, penalty.penaltyDistanceText, penalty.side], ["penaltyGoal", "6m", "away"]);
  });

  test("a futsal «(10m)» penalty, marked with its own class, is read and counted: the page is not partial", () => {
    const tenMetres = readSyncFixture("lff/protocol-futsal-et.html").replaceAll("penalty6", "penalty10").replaceAll("(6m)", "(10m)");
    const result = parseLffProtocol(tenMetres, expect);
    assert.equal(result.kind, "ok");
    const penalty = eventsOf(result)[1];
    assert.deepEqual([penalty.kind, penalty.penaltyDistanceText, penalty.side], ["penaltyGoal", "10m", "away"]);
    assert.deepEqual(notesOf(result), notesOf(parseLffProtocol(readSyncFixture("lff/protocol-futsal-et.html"), expect)));
  });

  test("the separator alone is not extra time: without a numbered event after it the flag stays false", () => {
    const withoutLateGoal = readSyncFixture("lff/protocol-futsal-et.html").split("\n").filter((line) => !line.includes('<span class="seconds">30</span>')).join("\n");
    const result = parseLffProtocol(withoutLateGoal, expect);
    assert.equal(dataOf(result).extraTime, false);
  });
});

describe("parseLffProtocol on a penalty shootout", () => {
  const result = read("protocol-shootout.html");
  const data = dataOf(result);

  test("the shootout score and the kicks are separate from the match score and the events", () => {
    assert.equal(result.kind, "ok");
    assert.deepEqual(data.score, { home: 2, away: 2 });
    assert.deepEqual(data.shootout?.score, { home: 1, away: 2 });
  });

  test("the feed events hold no kicks and their goals add up to the match score", () => {
    assert.deepEqual(eventsOf(result).map((event) => `${event.kind} ${event.side} ${event.minuteText}`), [
      "goal home 10’", "goal away 40’", "goal home 60’", "goal away 85’",
    ]);
  });

  test("kicks keep their order, with scored or missed, and the side of a missed kick comes from the lineups", () => {
    assert.deepEqual(data.shootout?.kicks.map((kick) => `${kick.side} ${kick.player?.name} ${kick.scored ? "scored" : "missed"}`), [
      "home Jānis Paraugs scored",
      "away Zigmārs Konspekts scored",
      "home Mārtiņš Demo missed",
      "away Valdis Teorētiskais scored",
      "home Artūrs Imitācija missed",
      "away Uldis Sintētiskais missed",
    ]);
  });

  test("kicks scored per side equal the shootout score", () => {
    const scored = { home: 0, away: 0 };
    for (const kick of data.shootout?.kicks ?? []) if (kick.scored && kick.side) scored[kick.side] += 1;
    assert.deepEqual(scored, data.shootout?.score);
  });

  test("kicks without a shootout result are reported, not guessed", () => {
    const html = readSyncFixture("lff/protocol-shootout.html").replace(/<div class="res1Pen">1<\/div><div class="res2Pen">2<\/div>/, "");
    const broken = parseLffProtocol(html, EXPECT);
    assert.equal(broken.kind, "partial");
    assert.deepEqual(unreadOf(broken).map((item) => item.code), ["unreadableScore"]);
    assert.equal(dataOf(broken).shootout, null);
  });
});

describe("parseLffProtocol on protocols with less on them", () => {
  test("a protocol without lineups has lineups null, notes noLineups and scoreGoalsMismatch, and is ok", () => {
    const result = read("protocol-no-lineups.html");
    assert.equal(result.kind, "ok");
    assert.equal(dataOf(result).lineups, null);
    assert.deepEqual(dataOf(result).coaches, { home: [], away: [] });
    assert.deepEqual(notesOf(result), [
      { code: "noLineups" },
      { code: "scoreGoalsMismatch", detail: "score 0:3, goals in the feed 0:0" },
    ]);
  });

  test("a youth protocol with no feed tab has events null and no score mismatch", () => {
    const result = read("protocol-no-events.html");
    assert.equal(result.kind, "ok");
    assert.equal(dataOf(result).events, null);
    assert.deepEqual(notesOf(result), []);
  });

  test("a feed tab with only separators has an empty list and a score mismatch", () => {
    const result = read("protocol-feed-only-separators.html");
    assert.equal(result.kind, "ok");
    assert.deepEqual(dataOf(result).events, []);
    assert.deepEqual(notesOf(result), [{ code: "scoreGoalsMismatch", detail: "score 2:1, goals in the feed 0:0" }]);
  });

  test("without the «Rezervisti» heading nobody is a starter or a substitute: isStarter is null for all", () => {
    const result = read("protocol-no-bench.html");
    assert.equal(result.kind, "ok");
    const rows = [...(dataOf(result).lineups?.home ?? []), ...(dataOf(result).lineups?.away ?? [])];
    assert.equal(rows.length, 6);
    assert.ok(rows.every((row) => row.isStarter === null));
    assert.equal(eventsOf(result).some((event) => event.kind === "substitution"), false);
    assert.deepEqual(notesOf(result), []);
  });

  test("a protocol page with only a committee decision has its text, no lineups and no feed, and the full protocol has none", () => {
    const result = read("protocol-decision-only.html");
    assert.equal(result.kind, "ok");
    const data = dataOf(result);
    assert.deepEqual([data.decisionText, data.lineups, data.events, data.coaches], ["LFF DK Lēmums Nr. 26/-01", null, null, { home: [], away: [] }]);
    for (const name of ["protocol-full.html", "protocol-no-lineups.html", "protocol-future.html", "protocol-no-events.html"]) {
      assert.equal(dataOf(read(name, name === "protocol-future.html" ? { ...EXPECT, date: "2027-12-12" } : EXPECT)).decisionText, null, name);
    }
  });

  test("a game in the future has no score, no feed and no lineups, and is ok", () => {
    const result = read("protocol-future.html", { ...EXPECT, date: "2027-12-12" });
    assert.equal(result.kind, "ok");
    const data = dataOf(result);
    assert.deepEqual([data.score, data.events, data.lineups, data.date, data.time], [null, null, null, "2027-12-12", "17:00"]);
    assert.deepEqual(notesOf(result), []);
  });
});

describe("parseLffProtocol on odd minutes, events and names", () => {
  test("added time is a minute plus added minutes", () => {
    const result = read("protocol-added-time.html");
    assert.deepEqual(eventsOf(result).map((event) => [event.minute, event.addedMinutes, event.minuteText]), [[45, 1, "45+1’"], [90, 3, "90+3’"]]);
  });

  test("an event class the parser does not know is reported and the other events stay: partial", () => {
    const result = read("protocol-unknown-event.html");
    assert.equal(result.kind, "partial");
    assert.deepEqual(unreadOf(result), [{ code: "unknownEventClass", at: { part: "events", index: 2 }, detail: 'class="var_check"' }]);
    assert.deepEqual(eventsOf(result).map((event) => event.kind), ["goal", "yellow"]);
  });

  test("a separator the parser does not know is reported: partial", () => {
    const html = readSyncFixture("lff/protocol-full.html").replace("Spēle sākusies!", "Spēle pārtraukta!");
    const result = parseLffProtocol(html, EXPECT);
    assert.equal(result.kind, "partial");
    assert.deepEqual(unreadOf(result), [{ code: "unknownSeparator", at: { part: "events", index: 0 }, detail: "separator text of 17 characters" }]);
    assert.equal(eventsOf(result).length, 11);
  });

  test("a minute the parser cannot read is reported and the event is kept without a minute: partial", () => {
    const html = readSyncFixture("lff/protocol-full.html").replace("<h4 class=\"\">19’</h4>", '<h4 class="">drīz</h4>');
    const result = parseLffProtocol(html, EXPECT);
    assert.equal(result.kind, "partial");
    assert.deepEqual(unreadOf(result), [{ code: "unreadableMinute", at: { part: "events", index: 2 }, detail: "minute text of 4 characters" }]);
    assert.equal(eventsOf(result)[1].minute, null);
  });

  test("a missed penalty by a name found in both lineups has side null and a note", () => {
    const result = read("protocol-missed-penalty-namesake.html");
    assert.equal(eventsOf(result)[0].side, null);
    assert.deepEqual(notesOf(result).filter((note) => note.code === "missedPenaltySideUnknown"), [
      { code: "missedPenaltySideUnknown", at: { part: "events", index: 1 } },
    ]);
  });

  test("a missed penalty by a name found in no lineup has side null and a note", () => {
    const result = read("protocol-missed-penalty-unlisted.html");
    assert.equal(eventsOf(result)[0].side, null);
    assert.equal(notesOf(result).some((note) => note.code === "missedPenaltySideUnknown"), true);
  });

  test("an own goal whose running score does not rise for the other side has side null and a note", () => {
    const html = readSyncFixture("lff/protocol-full.html").replace("Savos vārtos! &nbsp;3:0", "Savos vārtos! &nbsp;2:1");
    const result = parseLffProtocol(html, EXPECT);
    const own = eventsOf(result).find((event) => event.kind === "ownGoal");
    assert.equal(own?.side, null);
    assert.equal(notesOf(result).some((note) => note.code === "ownGoalScoreConflict"), true);
  });

  test("a mark in brackets other than (C) and (G) is reported and stays in the name: partial", () => {
    const html = readSyncFixture("lff/protocol-full.html").replace("Edgars Modelis (C) (G)", "Edgars Modelis (X)");
    const result = parseLffProtocol(html, EXPECT);
    assert.equal(result.kind, "partial");
    assert.deepEqual(unreadOf(result).map((item) => item.code), ["unknownLineupMark"]);
    assert.equal(dataOf(result).lineups?.home[0].person.name, "Edgars Modelis (X)");
  });

  test("a mark written without a space, «(C)(G)», is read too", () => {
    const html = readSyncFixture("lff/protocol-full.html").replace("Edgars Modelis (C) (G)", "Edgars Modelis (C)(G)");
    const keeper = dataOf(parseLffProtocol(html, EXPECT)).lineups?.home[0];
    assert.deepEqual([keeper?.person.name, keeper?.isCaptain, keeper?.isGoalkeeper], ["Edgars Modelis", true, true]);
  });

  test("a lineup that disagrees with the feed is only noted", () => {
    const html = readSyncFixture("lff/protocol-full.html").replace('<li class="red"><div class="icon"></div>80\'</li>', "");
    const result = parseLffProtocol(html, EXPECT);
    assert.equal(result.kind, "ok");
    assert.deepEqual(notesOf(result), [{ code: "lineupEventsDisagree", detail: "red: 1 persons differ" }]);
  });

  test("a different date in the header is noted, not refused", () => {
    const result = read("protocol-full.html", { ...EXPECT, date: "2026-04-12" });
    assert.equal(result.kind, "ok");
    assert.deepEqual(notesOf(result), [{ code: "protocolDateDiffers", at: { part: "header", index: 0 } }]);
  });
});

describe("parseLffProtocol refuses pages that are not the expected one", () => {
  test("the page of another stage is notThisPage with both numbers", () => {
    assert.deepEqual(read("protocol-other-cid.html"), {
      kind: "notThisPage",
      expected: { cid: "5001", homeClubId: "1001", awayClubId: "2001" },
      found: { cid: "5002", homeClubId: "1001", awayClubId: "2001" },
    });
  });

  test("another club on the home side is notThisPage", () => {
    const result = read("protocol-full.html", { ...EXPECT, homeClubId: "1999" });
    assert.equal(result.kind, "notThisPage");
  });

  test("an expected club of null is not checked", () => {
    assert.equal(read("protocol-full.html", { ...EXPECT, homeClubId: null, awayClubId: null }).kind, "ok");
  });

  test("a team page is not a protocol: failed layoutUnknown", () => {
    const result = parseLffProtocol(readSyncFixture("lff/team-two-tabs.html"), EXPECT);
    assert.equal(result.kind === "failed" && result.reason, "layoutUnknown");
  });

  test("text that is not HTML is failed notHtml", () => {
    const result = parseLffProtocol("not a page", EXPECT);
    assert.equal(result.kind === "failed" && result.reason, "notHtml");
  });
});

describe("parseLffProtocol on a page cut off in the middle", () => {
  test("a page cut inside the lineups table is failed layoutUnknown, not a protocol with fewer players", () => {
    const html = readSyncFixture("lff/protocol-full.html");
    const result = parseLffProtocol(html.slice(0, html.indexOf('<tr class="bench')), EXPECT);
    assert.equal(result.kind === "failed" && result.reason, "layoutUnknown");
  });
});
