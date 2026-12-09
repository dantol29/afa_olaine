// The «Spēles» tab of an LFF team page. Pure: no network, no database, never throws.
import type { Cheerio, CheerioAPI } from "cheerio";
import type { AnyNode } from "domhandler";

import { absoluteUrl, loadWholePage, parseHhMm, parseNamedMonthDate, queryParam, textOf, trailingIdFromPath } from "../html";
import {
  failed, finish, guard, notThisPage,
  type HhMm, type IsoDate, type ListParseResult, type Note, type Score, type SourceText, type Unread,
} from "../result";
import { checkLffTeamPage, findLffTab, type LffTeamExpectation } from "./team-page";

export type LffClubRef = { name: SourceText; clubId: string | null; logoUrl: string | null };

export type LffFixture = {
  sequence: number; // position of the row among the rows of the tab, from 0
  externalId: string | null;
  date: IsoDate;
  time: HhMm | null;
  competitionText: SourceText;
  roundText: SourceText | null;
  home: LffClubRef;
  away: LffClubRef;
  venueText: SourceText | null;
  score: Score | null;
  /** The penalty shootout result, shown next to the score of a game that was decided by one. */
  shootoutScore: Score | null;
  resultMarks: SourceText[];
  protocolUrl: string | null;
};
export type LffFixturesPage = {
  cid: string;
  clubId: string;
  teamName: SourceText;
  stageName: SourceText;
  fixtures: LffFixture[];
  /** Absolute links of the other pages of a paged list, in page order; [] when the list is on one page. */
  otherPages: string[];
};

const ROUND_SEPARATOR = ", ";
const GENID = /^stats_competition_(\d+)_/;

type ClubReading = { club: LffClubRef; digits: number[]; marks: string[]; sawDash: boolean; shootout: string | null; strangeChildren: number };

const MAIN_RESULT_CLASS = /(^|\s)res[12](\s|$)/;
const SHOOTOUT_RESULT_SELECTOR = ".res1pen, .res2pen";

function readClub($: CheerioAPI, club: Cheerio<AnyNode>, pageUrl: string): ClubReading {
  const link = club.find('a[href*="/klubi/"]').first();
  const name = textOf(link.length > 0 ? link : club.find(".title").first());
  const logo = club.find("img").first();
  // A game decided on penalties has two spans: the score (res1 withPen) and the shootout result (res1pen). Read apart.
  const result = club.find(".result").first();
  const shootoutSpan = result.children(SHOOTOUT_RESULT_SELECTOR);
  const mainPart = result.clone();
  mainPart.children(SHOOTOUT_RESULT_SELECTOR).remove();
  const strangeChildren = mainPart.children().toArray().filter((child) => !MAIN_RESULT_CLASS.test(child.attribs?.class ?? "")).length;
  const text = textOf(mainPart);
  const tokens = text === "" ? [] : text.split(" ");
  return {
    club: {
      name,
      clubId: trailingIdFromPath(link.attr("href")?.split("?")[0]),
      logoUrl: absoluteUrl(logo.attr("src") ?? logo.attr("data-src"), pageUrl),
    },
    digits: tokens.filter((token) => /^\d+$/.test(token)).map(Number),
    marks: tokens.filter((token) => token !== "-" && !/^\d+$/.test(token)),
    sawDash: tokens.includes("-"),
    shootout: shootoutSpan.length === 0 ? null : textOf(shootoutSpan),
    strangeChildren,
  };
}

type PagingReading = { otherPages: string[]; pageCount: number };

/** The paging block of a games tab (`...&pg=2&tab=fixtures`). `pageCount` counts every page number shown, the current
 *  one included, so a block is noticed even when no link carries a readable `pg=`. `otherPages` holds the absolute links of
 *  the other pages of the same stage, in page order, without repeats. */
function readPaging($: CheerioAPI, tab: Cheerio<AnyNode>, pageUrl: string, cid: string): PagingReading {
  const numbers = new Set<string>();
  tab.find(".paging .selectedPage, .paging a").each((_, element) => {
    const text = textOf($(element));
    if (/^\d+$/.test(text)) numbers.add(text);
  });
  const selected = textOf(tab.find(".paging .selectedPage").first());
  const pages = new Map<number, string>();
  tab.find(".paging a[href]").each((_, link) => {
    const href = absoluteUrl($(link).attr("href"), pageUrl);
    const number = Number(queryParam(href ?? undefined, "pg"));
    if (!href || queryParam(href, "cid") !== cid || !Number.isInteger(number) || number < 1 || String(number) === selected) return;
    if (!pages.has(number)) pages.set(number, href);
  });
  return { otherPages: [...pages].sort((x, y) => x[0] - y[0]).map(([, url]) => url), pageCount: numbers.size };
}

export function parseLffFixtures(
  html: string,
  expect: LffTeamExpectation,
  pageUrl: string,
): ListParseResult<LffFixturesPage> {
  return guard(() => {
    const $ = loadWholePage(html);
    if ("kind" in $) return $;
    const page = checkLffTeamPage($, expect, "fixtures");
    if ("kind" in page) return page;
    const tab = findLffTab($, { customId: "fixtures" });
    const container = tab?.find("div[data-genid]").first();
    if (!container || container.length === 0) return failed("layoutUnknown", "no fixtures block with data-genid in the fixtures tab");
    const genidCid = (container.attr("data-genid") ?? "").match(GENID)?.[1];
    if (genidCid === undefined) return failed("layoutUnknown", "unreadable data-genid of the fixtures block");
    if (genidCid !== expect.cid) {
      return notThisPage({ cid: expect.cid, clubId: expect.clubId }, { cid: genidCid, clubId: page.clubId });
    }

    const rows = container.find(".tr").toArray();
    const fixtures: LffFixture[] = [];
    const unread: Unread[] = [];
    const notes: Note[] = [];
    const seenIds = new Set<string>();

    rows.forEach((element, index) => {
      const row = $(element);
      const at = { part: "fixtures" as const, index };
      if (!row.hasClass("match")) {
        unread.push({ code: "unknownRow", at, detail: `class="${(row.attr("class") ?? "").trim()}"` });
        return;
      }

      const dateBox = row.find(".date").first();
      const date = parseNamedMonthDate(textOf(dateBox.find("h5")), textOf(dateBox.find("h6")), textOf(dateBox.find(".h8")));
      if (!date) {
        unread.push({ code: "rowWithoutDate", at, detail: "day, month or year of .date is missing or unknown" });
        return;
      }
      const clubNodes = row.find(".clubs .club").toArray();
      if (clubNodes.length !== 2) {
        unread.push({ code: "rowWithoutClubs", at, detail: `${clubNodes.length} clubs in .clubs` });
        return;
      }
      const home = readClub($, $(clubNodes[0]), pageUrl);
      const away = readClub($, $(clubNodes[1]), pageUrl);
      if (home.club.name === "" || away.club.name === "") {
        unread.push({ code: "rowWithoutClubs", at, detail: "club name is empty" });
        return;
      }

      const externalId = row.attr("data-id")?.trim() || null;
      if (externalId === null) notes.push({ code: "noExternalId", at });
      else if (seenIds.has(externalId)) notes.push({ code: "duplicateExternalId", at, detail: `data-id ${externalId}` });
      seenIds.add(externalId ?? "");

      const time = parseHhMm(textOf(dateBox.find(".h7")));
      if (time === null) notes.push({ code: "noTime", at });

      const competitionText = textOf(row.find(".competition").first());
      const lastSeparator = competitionText.lastIndexOf(ROUND_SEPARATOR);
      const roundText = lastSeparator >= 0 ? competitionText.slice(lastSeparator + ROUND_SEPARATOR.length) : null;
      if (roundText === null || roundText === "") notes.push({ code: "roundTextUnsplit", at });

      const venueText = textOf(row.find(".stadium").first()) || null;
      if (venueText === null) notes.push({ code: "noVenue", at });

      const resultMarks = [...home.marks, ...away.marks];
      for (const mark of resultMarks) unread.push({ code: "unknownResultMark", at, detail: `mark of ${mark.length} characters` });
      for (const side of [home, away]) {
        if (side.strangeChildren > 0) unread.push({ code: "unknownResultMark", at, detail: `${side.strangeChildren} unexpected elements in .result` });
      }
      let score: Score | null = null;
      const digitCount = home.digits.length + away.digits.length;
      if (resultMarks.length === 0 && home.digits.length === 1 && away.digits.length === 1) {
        score = { home: home.digits[0], away: away.digits[0] };
      } else if (resultMarks.length === 0 && (digitCount > 0 || home.sawDash !== away.sawDash)) {
        unread.push({ code: "unreadableScore", at, detail: `${home.digits.length} and ${away.digits.length} numbers in the two results` });
      }
      let shootoutScore: Score | null = null;
      if (home.shootout !== null || away.shootout !== null) {
        if (/^\d+$/.test(home.shootout ?? "") && /^\d+$/.test(away.shootout ?? "")) {
          shootoutScore = { home: Number(home.shootout), away: Number(away.shootout) };
        } else unread.push({ code: "unreadableScore", at, detail: "shootout result of one side or not a number" });
      }

      if (home.club.clubId !== expect.clubId && away.club.clubId !== expect.clubId) {
        notes.push({ code: "rowWithoutOurClub", at });
      }
      const protocolHref = row.find('a[href*="/speles/"]').first().attr("href");
      fixtures.push({
        sequence: index,
        externalId,
        date,
        time,
        competitionText,
        roundText: roundText === "" ? null : roundText,
        home: home.club,
        away: away.club,
        venueText,
        score,
        shootoutScore,
        resultMarks,
        protocolUrl: absoluteUrl(protocolHref, pageUrl),
      });
    });

    if (rows.length === 0) {
      // No sample of an LFF team without games exists yet, so an empty list is not trusted as «no games».
      return failed("emptyListUnconfirmed", "the fixtures block has no rows");
    }
    // Without a players list the page does not name its club, so a list with none of that club's games is another page.
    const ours = (fixture: LffFixture) => fixture.home.clubId === expect.clubId || fixture.away.clubId === expect.clubId;
    if (page.clubId === null && fixtures.length > 0 && !fixtures.some(ours)) {
      return notThisPage({ cid: expect.cid, clubId: expect.clubId }, { cid: page.cid, clubId: null });
    }
    const { otherPages, pageCount } = readPaging($, tab as Cheerio<AnyNode>, pageUrl, page.cid);
    const morePages = Math.max(otherPages.length, pageCount - 1);
    if (morePages > 0) unread.push({ code: "unknownRow", at: { part: "fixtures", index: rows.length }, detail: `more pages: ${morePages}` });
    const data: LffFixturesPage = {
      cid: page.cid,
      clubId: expect.clubId,
      teamName: page.teamName,
      stageName: page.stageName,
      fixtures,
      otherPages,
    };
    return finish(data, unread, notes);
  });
}
