// A Viola game page (/kalendars/<idGame>/): header with both teams, score, date, time and venue, and the table of
// goals and cards. Viola has no lineups, referees or coaches. Pure: no network, no database, never throws.
import type { Cheerio, CheerioAPI } from "cheerio";
import type { AnyNode } from "domhandler";

import { loadWholePage, parseDottedDate, parseHhMm, parseMinute, queryParam, textOf } from "../html";
import {
  failed, finish, guard, notThisPage,
  type HhMm, type IsoDate, type Note, type ParseResult, type RowRef, type Score, type Side, type SourceText, type Unread,
} from "../result";

/** `teamId` is the number in /komandas/<slug>/<id>/?season=N: the team's own number on Viola, the same in every season. */
export type ViolaTeamRef = { name: SourceText; teamId: string | null };
export type ViolaPersonRef = { name: SourceText; personId: string | null };
export type ViolaEventKind = "goal" | "yellow" | "red";
export type ViolaEvent = {
  sequence: number; // position of the row in the goals table, from 0
  kind: ViolaEventKind;
  side: Side; // the column the event is shown in: left is home
  minute: number | null;
  minuteText: SourceText;
  /** null for a goal whose scorer link is empty on the page: the goal is real (the score rises), the scorer unknown. */
  player: ViolaPersonRef | null;
  /** The assist: the second name, in brackets on the page. */
  secondPlayer: ViolaPersonRef | null;
  /** The running score after a goal; cards have none. */
  runningScore: Score | null;
};
export type ViolaGame = {
  seasonId: string;
  date: IsoDate | null;
  time: HhMm | null;
  venueText: SourceText | null;
  home: ViolaTeamRef;
  away: ViolaTeamRef;
  /** null for a game that has no score row yet. */
  score: Score | null;
  events: ViolaEvent[];
};
export type ViolaGameExpectation = { seasonId: string; homeTeamId?: string; awayTeamId?: string };

// The icon class of an event in the goals table. `yellowpenalty` and `redpenalty` are the site's own names of its
// yellow and red card icons (11 x 16 px card pictures); any other class is reported, not guessed.
const EVENT_KIND_BY_CLASS: Record<string, ViolaEventKind> = { goal: "goal", yellowpenalty: "yellow", redpenalty: "red" };
/** The number that ends a path like '/komandas/some-team/7/?season=9' or '/statistika/some-name/101/'. */
function idFromPath(href: string | undefined): string | null {
  return href?.split(/[?#]/)[0].match(/\/(\d+)\/?$/)?.[1] ?? null;
}

const HEADER_ROW: RowRef = { part: "header", index: 0 };

function teamFrom(link: Cheerio<AnyNode>): { team: ViolaTeamRef; seasonId: string | null } {
  const href = link.attr("href");
  return { team: { name: textOf(link), teamId: idFromPath(href) }, seasonId: queryParam(href, "season") };
}

function readScore(first: string, second: string): Score | "unreadable" | null {
  if (first === "" && second === "") return null;
  return /^\d+$/.test(first) && /^\d+$/.test(second) ? { home: Number(first), away: Number(second) } : "unreadable";
}

/** The date and time are the text before the line break of the "when and where" cell, the venue the text after it. */
function readWhenWhere($: CheerioAPI, cell: Cheerio<AnyNode>): { date: IsoDate | null; time: HhMm | null; venueText: SourceText | null } {
  const [whenHtml, ...whereParts] = (cell.html() ?? "").split(/<br\s*\/?>/i);
  const textOfHtml = (html: string) => textOf($(`<span>${html}</span>`));
  const when = textOfHtml(whenHtml);
  const venue = textOfHtml(whereParts.join(" "));
  return { date: parseDottedDate(when), time: parseHhMm(when), venueText: venue === "" ? null : venue };
}

function personFrom(link: Cheerio<AnyNode>, brackets: boolean): ViolaPersonRef | null {
  let name = textOf(link);
  if (brackets) {
    const inner = name.match(/^\((.*)\)$/);
    if (!inner) return null;
    name = inner[1].trim();
  }
  return name === "" ? null : { name, personId: idFromPath(link.attr("href")) };
}

/** The event when the row can be read at all, plus what was lost on the way. */
type ReadEvent = { event: ViolaEvent | null; unread: Unread[]; notes: Note[] };

function readEventRow($: CheerioAPI, row: Cheerio<AnyNode>, index: number): ReadEvent {
  const at: RowRef = { part: "events", index };
  const unknown = (detail: string): ReadEvent => ({ event: null, unread: [{ code: "unknownRow", at, detail }], notes: [] });
  const cells = row.children("td");
  const players = cells.filter(".player").toArray().map((cell) => $(cell));
  const results = cells.filter(".result").toArray().map((cell) => textOf($(cell)));
  if (cells.filter(".time").length !== 1 || players.length !== 2 || results.length !== 2) {
    return unknown(`${cells.length} cells, ${players.length} player cells, ${results.length} score cells`);
  }
  // The side is the column that holds an event icon; the other column is only whitespace.
  const marked = players.map((cell) => cell.find("span.img.event").length);
  if (marked[0] + marked[1] !== 1) return unknown(`event icons: ${marked[0]} left, ${marked[1]} right`);
  const side: Side = marked[0] === 1 ? "home" : "away";
  const cell = players[marked[0] === 1 ? 0 : 1];

  const classes = (cell.find("span.img.event").attr("class") ?? "").split(/\s+/).filter((name) => name !== "" && name !== "img" && name !== "event");
  const kind = classes.length === 1 ? EVENT_KIND_BY_CLASS[classes[0]] : undefined;
  if (!kind) return { event: null, unread: [{ code: "unknownEventClass", at, detail: `class "${classes.join(" ")}"` }], notes: [] };

  const links = cell.find("a.player").toArray().map((link) => $(link));
  const player = links.length >= 1 ? personFrom(links[0], false) : null;
  const secondPlayer = links.length === 2 && kind === "goal" ? personFrom(links[1], true) : null;
  // A goal can come with an empty scorer link (no name, no number): the goal is kept, the scorer left unknown.
  // A first link in brackets is an assist: it is never taken as the scorer.
  const firstIsAssist = links.length >= 1 && /^\(.*\)$/.test(textOf(links[0]));
  const scorerUnknown = kind === "goal" && links.length >= 1 && links.length <= 2 && textOf(links[0]) === "";
  if (firstIsAssist || (!player && !scorerUnknown) || links.length > 2 || (links.length === 2 && !secondPlayer)) return unknown(`${links.length} player links`);

  const minuteText = textOf(cells.filter(".time"));
  const minute = parseMinute(minuteText);
  const runningScore = readScore(results[0], results[1]);
  const event: ViolaEvent = {
    sequence: index, kind, side,
    minute: minute.kind === "minute" ? minute.minute : null,
    minuteText, player, secondPlayer,
    runningScore: runningScore === "unreadable" ? null : runningScore,
  };
  // A minute or a score that cannot be read keeps the event but is reported, because a value was lost.
  const lost: Unread[] = [];
  if (minute.kind !== "minute") lost.push({ code: "unreadableMinute", at, detail: `minute text of ${minuteText.length} characters` });
  if (runningScore === "unreadable") lost.push({ code: "unreadableScore", at, detail: "running score of a goal" });
  return { event, unread: lost, notes: scorerUnknown ? [{ code: "goalWithoutPlayer", at }] : [] };
}

/** Reads a Viola game page. `notThisPage` when a team link names another season or another team than expected. */
export function parseViolaGame(html: string, expect: ViolaGameExpectation): ParseResult<ViolaGame> {
  return guard(() => {
    const $ = loadWholePage(html);
    if ("kind" in $) return $;
    const resultTable = $("table.game_result").first();
    const teamLinks = $("div.game_result h1 a[href*='/komandas/']").toArray().map((link) => teamFrom($(link)));
    if (resultTable.length === 0) return failed("layoutUnknown", "no table.game_result");
    if (teamLinks.length !== 2) return failed("layoutUnknown", `${teamLinks.length} team links in the game header, expected 2`);
    const [home, away] = teamLinks;

    const found = { seasonId: home.seasonId === away.seasonId ? home.seasonId : null, homeTeamId: home.team.teamId, awayTeamId: away.team.teamId };
    const expected = { seasonId: expect.seasonId, homeTeamId: expect.homeTeamId ?? found.homeTeamId, awayTeamId: expect.awayTeamId ?? found.awayTeamId };
    if (found.seasonId !== expected.seasonId || found.homeTeamId !== expected.homeTeamId || found.awayTeamId !== expected.awayTeamId) {
      return notThisPage(expected, found);
    }

    const unread: Unread[] = [];
    const notes: Note[] = [];

    const scoreCells = resultTable.find("td.result").toArray().map((cell) => textOf($(cell)));
    let score: Score | null = null;
    if (scoreCells.length > 0) {
      const reading = scoreCells.length === 2 ? readScore(scoreCells[0], scoreCells[1]) : "unreadable";
      if (reading === "unreadable" || reading === null) unread.push({ code: "unreadableScore", at: HEADER_ROW, detail: `${scoreCells.length} score cells` });
      else score = reading;
    }

    const whenWhere = resultTable.find("tr.when_where td").first();
    const when = whenWhere.length > 0 ? readWhenWhere($, whenWhere) : { date: null, time: null, venueText: null };
    if (when.date === null) unread.push({ code: "rowWithoutDate", at: HEADER_ROW, detail: whenWhere.length > 0 ? "unreadable date" : "no when_where row" });
    if (when.time === null) notes.push({ code: "noTime", at: HEADER_ROW });
    if (when.venueText === null) notes.push({ code: "noVenue", at: HEADER_ROW });

    const events: ViolaEvent[] = [];
    // Rows with cells only: the header row of the table holds th cells.
    $("table.goals tr").filter((_, row) => $(row).children("td").length > 0).each((index, element) => {
      const read = readEventRow($, $(element), index);
      if (read.event) events.push(read.event);
      unread.push(...read.unread);
      notes.push(...read.notes);
    });

    if (score) {
      const goals: Score = { home: 0, away: 0 };
      for (const event of events) if (event.kind === "goal") goals[event.side] += 1;
      if (goals.home !== score.home || goals.away !== score.away) {
        notes.push({ code: "scoreGoalsMismatch", detail: `score ${score.home}:${score.away}, goals in the table ${goals.home}:${goals.away}` });
      }
    }

    return finish({ seasonId: expect.seasonId, ...when, home: home.team, away: away.team, score, events }, unread, notes);
  });
}
