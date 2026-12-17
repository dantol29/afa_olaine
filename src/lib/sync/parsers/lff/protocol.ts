// An LFF game protocol page (/speles/<slug>-<id>/): header, referees, the game feed and the lineups.
// Pure: no network, no database, never throws. It reports what the page says plus three conclusions the plan gives
// it: the side of an own goal, the side of a missed penalty (from the lineups), and the penalty shootout apart from the feed.
import type { Cheerio, CheerioAPI } from "cheerio";
import type { AnyNode } from "domhandler";

import {
  absoluteUrl, foldText, loadWholePage, parseCount, parseHhMm, parseMinute, parseNamedMonthDate,
  queryParam, textOf, trailingIdFromPath,
} from "../html";
import {
  failed, finish, guard, notThisPage,
  type HhMm, type IsoDate, type Note, type ParseResult, type Score, type Side, type SourceText, type Unread,
} from "../result";
import type { LffClubRef } from "./fixtures";
import { findLffTab, readLffPageCid } from "./team-page";

export type LffEventKind =
  | "goal" | "penaltyGoal" | "ownGoal" | "missedPenalty" | "yellow" | "secondYellow" | "red" | "substitution";
export type LffPersonRef = { name: SourceText; personId: string | null };
export type LffEvent = {
  sequence: number; // position of the row in the game feed, separators included, from 0
  kind: LffEventKind;
  side: Side | null;
  minute: number | null;
  seconds: number | null;
  addedMinutes: number | null;
  minuteText: SourceText;
  /** The author; for a substitution the player who came on. */
  player: LffPersonRef | null;
  /** For a goal the assist; for a substitution the player who went off. */
  secondPlayer: LffPersonRef | null;
  runningScore: Score | null;
  penaltyDistanceText: SourceText | null;
};
export type LffShootoutKick = { sequence: number; side: Side | null; player: LffPersonRef | null; scored: boolean };
export type LffLineupRow = {
  sequence: number; // position of the row among the rows of the lineups table, from 0
  number: number | null;
  person: LffPersonRef;
  /** firstteam: true, bench: false; null for every row when the table has no «Rezervisti» heading. */
  isStarter: boolean | null;
  isCaptain: boolean;
  isGoalkeeper: boolean;
  rowEventClasses: string[];
};
export type LffCoach = { sequence: number; name: SourceText; roleText: SourceText | null };
export type LffReferee = { sequence: number; roleText: SourceText; name: SourceText };
export type LffProtocol = {
  cid: string;
  date: IsoDate | null;
  time: HhMm | null;
  venueText: SourceText | null;
  attendance: number | null;
  competitionText: SourceText;
  roundText: SourceText | null;
  home: LffClubRef;
  away: LffClubRef;
  score: Score | null;
  shootout: { score: Score; kicks: LffShootoutKick[] } | null;
  extraTime: boolean;
  referees: LffReferee[];
  /** null: no feed tab or no feed block (youth games); []: the feed is there without events. Shootout kicks are not events. */
  events: LffEvent[] | null;
  /** null: no lineups table. */
  lineups: { home: LffLineupRow[]; away: LffLineupRow[] } | null;
  coaches: { home: LffCoach[]; away: LffCoach[] };
  /** «LFF DK Lēmums Nr. …»: the protocol tab holds only a decision of the disciplinary committee, no lineups and no feed (a result awarded at the table). Otherwise null. */
  decisionText: SourceText | null;
};
export type LffProtocolExpectation = {
  cid: string;
  homeClubId: string | null;
  awayClubId: string | null;
  date?: IsoDate;
};

const LFF_BASE_URL = "https://lff.lv/";
const BENCH_HEADING = "Rezervisti";
const SECOND_HALF_END = "Beidzies otrais puslaiks";
const KNOWN_SEPARATORS = new Set(
  ["Spēle sākusies!", "Otrā puslaika sākums", "Beidzies pirmais puslaiks", "Spēle beigusies!", SECOND_HALF_END].map(foldText),
);

const EVENT_KIND_BY_CLASS: Record<string, LffEventKind> = {
  goal: "goal", penalty: "penaltyGoal", penalty6: "penaltyGoal", penalty10: "penaltyGoal", own_goal: "ownGoal", penalty_failed: "missedPenalty",
  yellow: "yellow", second_yellow: "secondYellow", red: "red", substitution: "substitution",
};
// What the lineup shows next to a player, in the vocabulary of the feed (substitutions split by direction).
const LINEUP_KIND_BY_CLASS: Record<string, string> = {
  goal: "goal", penalty: "penaltyGoal", penalty6: "penaltyGoal", penalty10: "penaltyGoal", own_goal: "ownGoal", penalty_failed: "missedPenalty",
  yellow: "yellow", second_yellow: "secondYellow", red: "red", substitutionIn: "substitutionIn", substitutionOut: "substitutionOut",
};

const opposite = (side: Side): Side => (side === "home" ? "away" : "home");

function readScore(first: string, second: string): Score | "unreadable" | null {
  if (first === "" && second === "") return null;
  return /^\d+$/.test(first) && /^\d+$/.test(second) ? { home: Number(first), away: Number(second) } : "unreadable";
}

/** The name is the text of the node (or `shownName` when the node's text carries marks to be dropped); the id comes from a player link, if any. */
function personFrom(node: Cheerio<AnyNode>, shownName?: string): LffPersonRef | null {
  const text = shownName ?? textOf(node);
  if (text === "") return null;
  const link = node.is("a") ? node : node.find("a").first();
  return { name: text, personId: trailingIdFromPath(link.attr("href")?.includes("/speletaji/") ? link.attr("href") : undefined) };
}

function clubFrom($: CheerioAPI, club: Cheerio<AnyNode>): { ref: LffClubRef; cid: string | null } {
  const link = club.find("a").first();
  const name = textOf(link.children("span").first()) || textOf(link);
  const href = link.attr("href");
  return {
    ref: {
      name,
      clubId: trailingIdFromPath(href?.split("?")[0]),
      logoUrl: absoluteUrl(club.find("img").first().attr("src"), LFF_BASE_URL),
    },
    cid: queryParam(href, "cid"),
  };
}

/** Strips the trailing «(C)» and «(G)» marks; any other mark in brackets stays in the name and is reported. */
function stripLineupMarks(raw: string): { name: string; isCaptain: boolean; isGoalkeeper: boolean; unknownMark: boolean } {
  let name = raw;
  let isCaptain = false;
  let isGoalkeeper = false;
  let unknownMark = false;
  for (;;) {
    const match = name.match(/\s*\(([^()]*)\)\s*$/);
    if (!match) break;
    const mark = match[1].trim().toUpperCase();
    if (mark === "C") isCaptain = true;
    else if (mark === "G") isGoalkeeper = true;
    else {
      unknownMark = true;
      break;
    }
    name = name.slice(0, match.index).trim();
  }
  return { name, isCaptain, isGoalkeeper, unknownMark };
}

type Lineups = { home: LffLineupRow[]; away: LffLineupRow[] };

function readLineups($: CheerioAPI, tab: Cheerio<AnyNode> | null, unread: Unread[]): { lineups: Lineups | null; coaches: { home: LffCoach[]; away: LffCoach[] } } {
  const coaches = { home: [] as LffCoach[], away: [] as LffCoach[] };
  const table = tab?.find("table.teams").first();
  if (!table || table.length === 0) return { lineups: null, coaches };
  const rows = table.find("tr").toArray();
  const hasBenchHeading = rows.some((row) => $(row).hasClass("subtitle") && foldText(textOf($(row).children("td").eq(1))) === foldText(BENCH_HEADING));
  const lineups: Lineups = { home: [], away: [] };
  const roles: Record<Side, string | null> = { home: null, away: null };
  const columns: Record<Side, { number: number; name: number }> = { home: { number: 0, name: 1 }, away: { number: 3, name: 4 } };

  rows.forEach((element, index) => {
    const row = $(element);
    const at = { part: "lineups" as const, index };
    if (row.hasClass("clubs")) return;
    const cells = row.children("td");
    if (!row.hasClass("firstteam") && !row.hasClass("bench") && !row.hasClass("subtitle") && !row.hasClass("coaches")) {
      unread.push({ code: "unknownRow", at, detail: `class="${(row.attr("class") ?? "").trim()}"` });
      return;
    }
    if (cells.length !== 5) {
      unread.push({ code: "unknownRow", at, detail: `${cells.length} cells in a lineup row` });
      return;
    }
    if (row.hasClass("subtitle")) {
      if (foldText(textOf(cells.eq(1))) === foldText(BENCH_HEADING)) return;
      roles.home = textOf(cells.eq(1)) || null;
      roles.away = textOf(cells.eq(4)) || null;
      return;
    }
    for (const side of ["home", "away"] as const) {
      const nameCell = cells.eq(columns[side].name);
      const numberText = textOf(cells.eq(columns[side].number));
      if (row.hasClass("coaches")) {
        const name = textOf(nameCell);
        if (name !== "") coaches[side].push({ sequence: index, name, roleText: roles[side] });
        continue;
      }
      const nameNode = nameCell.find("span, a").first();
      const rawName = textOf(nameNode);
      if (rawName === "") {
        // An empty cell of the shorter squad: no number and no name. A number alone is not a player.
        if (numberText !== "") unread.push({ code: "unknownRow", at, detail: "a shirt number without a name" });
        continue;
      }
      const marks = stripLineupMarks(rawName);
      if (marks.unknownMark) unread.push({ code: "unknownLineupMark", at, detail: "a mark in brackets after the name" });
      lineups[side].push({
        sequence: index,
        number: parseCount(numberText),
        person: personFrom(nameNode, marks.name) ?? { name: rawName, personId: null },
        isStarter: row.hasClass("bench") ? false : hasBenchHeading ? true : null,
        isCaptain: marks.isCaptain,
        isGoalkeeper: marks.isGoalkeeper,
        rowEventClasses: nameCell.find("ul.events li").toArray().map((li) => ($(li).attr("class") ?? "").trim()),
      });
    }
  });
  return { lineups, coaches };
}

function sideOfEventRow(row: Cheerio<AnyNode>): Side | null {
  if (row.hasClass("club1event")) return "home";
  if (row.hasClass("club2event")) return "away";
  return null;
}

type FeedReading = {
  events: LffEvent[];
  kicks: LffShootoutKick[];
  extraTime: boolean;
};

function readFeed(
  $: CheerioAPI,
  rows: AnyNode[],
  lineups: Lineups | null,
  unread: Unread[],
  notes: Note[],
): FeedReading {
  const events: LffEvent[] = [];
  const kicks: LffShootoutKick[] = [];
  let extraTime = false;
  let secondHalfEnded = false;
  const running: Score = { home: 0, away: 0 };

  // The side of a missed penalty is not in the feed: it is the side whose lineup has the player.
  const sideFromLineups = (person: LffPersonRef | null): Side | null => {
    if (!person || !lineups) return null;
    const inHome = lineups.home.some((row) => row.person.name === person.name);
    const inAway = lineups.away.some((row) => row.person.name === person.name);
    if (inHome === inAway) return null;
    return inHome ? "home" : "away";
  };

  rows.forEach((element, index) => {
    const row = $(element);
    const at = { part: "events" as const, index };
    if (row.hasClass("separator")) {
      const text = textOf(row);
      if (!KNOWN_SEPARATORS.has(foldText(text))) {
        unread.push({ code: "unknownSeparator", at, detail: `separator text of ${text.length} characters` });
      }
      if (foldText(text) === foldText(SECOND_HALF_END)) secondHalfEnded = true;
      return;
    }
    if (!row.hasClass("event")) {
      unread.push({ code: "unknownRow", at, detail: `class="${(row.attr("class") ?? "").trim()}"` });
      return;
    }
    const body = row.children("div").not(".minute, .background").first();
    const classes = (body.attr("class") ?? "").split(/\s+/).filter(Boolean);
    const classKey = classes.find((name) => name in EVENT_KIND_BY_CLASS);
    if (!classKey) {
      unread.push({ code: "unknownEventClass", at, detail: `class="${classes.join(" ")}"` });
      return;
    }
    const kind = EVENT_KIND_BY_CLASS[classKey];
    const minuteText = textOf(row.find(".minute h4").first());
    const minute = parseMinute(minuteText);
    const heading = textOf(body.find("h3").first());
    const runningMatch = heading.match(/(\d+)\s*:\s*(\d+)$/);
    const runningScore: Score | null = runningMatch ? { home: Number(runningMatch[1]), away: Number(runningMatch[2]) } : null;
    const distance = heading.match(/\((\d+)\s*m\)/);

    let player: LffPersonRef | null;
    let secondPlayer: LffPersonRef | null;
    if (kind === "substitution") {
      player = personFrom(body.find(".player2 b").first());
      secondPlayer = personFrom(body.find(".player1 b").first());
    } else {
      const named = body.find("span").toArray()
        .map((span) => ({ isAssist: foldText(textOf($(span))).includes("piesp"), person: personFrom($(span).find("b").first()) }))
        .filter((entry) => entry.person !== null);
      player = named.find((entry) => !entry.isAssist)?.person ?? personFrom(body.find("b").first());
      secondPlayer = named.find((entry) => entry.isAssist)?.person ?? null;
    }

    if (minute.kind === "shootout") {
      if (kind !== "penaltyGoal" && kind !== "missedPenalty") {
        unread.push({ code: "unknownEventClass", at, detail: `shootout row of class ${classKey}` });
        return;
      }
      kicks.push({
        sequence: index,
        side: kind === "penaltyGoal" ? sideOfEventRow(row) : sideFromLineups(player),
        player,
        scored: kind === "penaltyGoal",
      });
      return;
    }
    if (minute.kind === "unreadable") {
      unread.push({ code: "unreadableMinute", at, detail: `minute text of ${minuteText.length} characters` });
    }
    if (minute.kind === "minute" && secondHalfEnded) extraTime = true;

    let side = sideOfEventRow(row);
    if (kind === "missedPenalty") {
      side = sideFromLineups(player);
      if (side === null) notes.push({ code: "missedPenaltySideUnknown", at });
    } else if (kind === "ownGoal" && side !== null) {
      // The row names the player's own club; the goal counts for the other side.
      const beneficiary = opposite(side);
      if (runningScore && runningScore[beneficiary] !== running[beneficiary] + 1) {
        side = null;
        notes.push({ code: "ownGoalScoreConflict", at });
      } else side = beneficiary;
    }
    if ((kind === "goal" || kind === "penaltyGoal" || kind === "ownGoal") && side !== null) {
      if (runningScore) {
        running.home = runningScore.home;
        running.away = runningScore.away;
      } else running[side] += 1;
    }

    events.push({
      sequence: index,
      kind,
      side,
      minute: minute.kind === "minute" ? minute.minute : null,
      seconds: minute.kind === "minute" ? minute.seconds : null,
      addedMinutes: minute.kind === "minute" ? minute.addedMinutes : null,
      minuteText,
      player,
      secondPlayer,
      runningScore: kind === "goal" || kind === "penaltyGoal" || kind === "ownGoal" ? runningScore : null,
      penaltyDistanceText: distance ? `${distance[1]}m` : null,
    });
  });
  return { events, kicks, extraTime };
}

/** Per person and kind: how many times the lineups and the feed show it. Differences are only noted. */
function compareLineupsWithFeed(lineups: Lineups, events: LffEvent[]): Note[] {
  const counts = new Map<string, { lineup: number; feed: number }>();
  const bump = (kind: string, name: string, field: "lineup" | "feed") => {
    const key = `${kind}\u0000${name}`;
    const entry = counts.get(key) ?? { lineup: 0, feed: 0 };
    entry[field] += 1;
    counts.set(key, entry);
  };
  for (const row of [...lineups.home, ...lineups.away]) {
    for (const cls of row.rowEventClasses) {
      const kind = LINEUP_KIND_BY_CLASS[cls];
      if (kind) bump(kind, row.person.name, "lineup");
    }
  }
  for (const event of events) {
    if (event.kind === "substitution") {
      if (event.player) bump("substitutionIn", event.player.name, "feed");
      if (event.secondPlayer) bump("substitutionOut", event.secondPlayer.name, "feed");
    } else if (event.player) bump(event.kind, event.player.name, "feed");
  }
  const differing = new Map<string, number>();
  for (const [key, entry] of counts) {
    if (entry.lineup !== entry.feed) {
      const kind = key.split("\u0000")[0];
      differing.set(kind, (differing.get(kind) ?? 0) + 1);
    }
  }
  return [...differing].map(([kind, persons]) => ({ code: "lineupEventsDisagree" as const, detail: `${kind}: ${persons} persons differ` }));
}

const DECISION_WORD = "lemums";

/** The protocol tab with a «supplement» line naming a decision and nothing of a game (no table of lineups, no feed block). */
function readDecision($: CheerioAPI, lineupTab: Cheerio<AnyNode> | null, hasLineups: boolean, hasFeed: boolean): SourceText | null {
  if (!lineupTab || hasLineups || hasFeed) return null;
  const line = textOf(lineupTab.find(".matchreport .supplement").first());
  return foldText(line).includes(DECISION_WORD) ? line : null;
}

export function parseLffProtocol(html: string, expect: LffProtocolExpectation): ParseResult<LffProtocol> {
  return guard(() => {
    const $ = loadWholePage(html);
    if ("kind" in $) return $;
    const pageCid = readLffPageCid($);
    if (pageCid === null) return failed("layoutUnknown", "no div.content.competition_<cid>");
    const header = $(".matchHeader").first();
    const homeBox = header.find(".club1").first();
    const awayBox = header.find(".club2").first();
    if (header.length === 0 || homeBox.length === 0 || awayBox.length === 0) return failed("layoutUnknown", "no match header with two clubs");
    const home = clubFrom($, homeBox);
    const away = clubFrom($, awayBox);

    const expected = { cid: expect.cid, homeClubId: expect.homeClubId, awayClubId: expect.awayClubId };
    const found = { cid: pageCid, homeClubId: home.ref.clubId, awayClubId: away.ref.clubId };
    const linkCids = [home.cid, away.cid];
    if (pageCid !== expect.cid) return notThisPage(expected, found);
    if (linkCids.some((cid) => cid !== expect.cid)) return notThisPage(expected, { ...found, cid: linkCids.find((cid) => cid !== expect.cid) ?? null });
    if ((expect.homeClubId !== null && home.ref.clubId !== expect.homeClubId) || (expect.awayClubId !== null && away.ref.clubId !== expect.awayClubId)) {
      return notThisPage(expected, found);
    }

    const unread: Unread[] = [];
    const notes: Note[] = [];
    const headerAt = { part: "header" as const, index: 0 };

    const dateText = textOf(header.find("li.date").first());
    const dateMatch = dateText.match(/(\d{1,2})\s+([^\s\d]+)\s+(\d{4})/);
    const date = dateMatch ? parseNamedMonthDate(dateMatch[1], dateMatch[2], dateMatch[3]) : null;
    if (date === null) unread.push({ code: "rowWithoutDate", at: headerAt, detail: "the date line of the header" });
    else if (expect.date !== undefined && expect.date !== date) notes.push({ code: "protocolDateDiffers", at: headerAt });
    const time = parseHhMm(dateText);

    const attendanceText = textOf(header.find(".attendance b").first()).replace(/\s/g, "");
    const spans = header.find("li.competition span").toArray().map((span) => textOf($(span)));
    const roundText = spans[1] ?? null;
    if (spans.length === 0) unread.push({ code: "unknownRow", at: headerAt, detail: "no competition line in the header" });
    if (spans.length === 1) notes.push({ code: "roundTextUnsplit", at: headerAt });

    const scoreReading = readScore(textOf(header.find(".line2 .res1").first()), textOf(header.find(".line2 .res2").first()));
    if (scoreReading === "unreadable") unread.push({ code: "unreadableScore", at: headerAt, detail: "result of the match" });
    const score = scoreReading === "unreadable" ? null : scoreReading;
    const penaltyReading = readScore(textOf(header.find(".line2 .res1Pen").first()), textOf(header.find(".line2 .res2Pen").first()));
    if (penaltyReading === "unreadable") unread.push({ code: "unreadableScore", at: headerAt, detail: "result of the shootout" });

    const referees: LffReferee[] = [];
    header.find(".officials li").each((index, item) => {
      const person = $(item).find("b").first();
      const name = textOf(person);
      const roleText = textOf($(item).clone().find("b").remove().end()).replace(/:$/, "").trim();
      if (name === "" || roleText === "") unread.push({ code: "unknownRow", at: { part: "referees", index }, detail: "a line without role or name" });
      else referees.push({ sequence: index, roleText, name });
    });

    const lineupTab = findLffTab($, { customId: "protokols" });
    const { lineups, coaches } = readLineups($, lineupTab, unread);
    if (lineups === null && score !== null) notes.push({ code: "noLineups" });

    const feedTab = findLffTab($, { customId: "gaita" });
    const feedBlock = feedTab?.find(".matchprogress").first();
    let events: LffEvent[] | null = null;
    let kicks: LffShootoutKick[] = [];
    let extraTime = false;
    if (feedBlock && feedBlock.length > 0) {
      const reading = readFeed($, feedBlock.find(".tr").toArray(), lineups, unread, notes);
      events = reading.events;
      kicks = reading.kicks;
      extraTime = reading.extraTime;
    }

    if (score && events) {
      const goals: Score = { home: 0, away: 0 };
      for (const event of events) {
        if ((event.kind === "goal" || event.kind === "penaltyGoal" || event.kind === "ownGoal") && event.side) goals[event.side] += 1;
      }
      if (goals.home !== score.home || goals.away !== score.away) {
        notes.push({ code: "scoreGoalsMismatch", detail: `score ${score.home}:${score.away}, goals in the feed ${goals.home}:${goals.away}` });
      }
    }
    if (lineups && events) notes.push(...compareLineupsWithFeed(lineups, events));

    let shootout: LffProtocol["shootout"] = null;
    if (penaltyReading !== null && penaltyReading !== "unreadable") shootout = { score: penaltyReading, kicks };
    else if (kicks.length > 0 && penaltyReading === null) {
      unread.push({ code: "unreadableScore", at: { part: "shootout", index: 0 }, detail: "shootout kicks without a shootout result" });
    }

    const data: LffProtocol = {
      cid: pageCid,
      date,
      time,
      venueText: textOf(header.find(".stadium").first()) || null,
      attendance: attendanceText === "" ? null : parseCount(attendanceText),
      competitionText: spans[0] ?? "",
      roundText,
      home: home.ref,
      away: away.ref,
      score,
      shootout,
      extraTime,
      referees,
      events,
      lineups,
      coaches,
      decisionText: readDecision($, lineupTab, lineups !== null, feedBlock !== undefined && feedBlock.length > 0),
    };
    return finish(data, unread, notes);
  });
}
