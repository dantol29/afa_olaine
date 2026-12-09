// The «Sastāvs» and «Oficiālās personas» tabs of an LFF team page. Pure: no network, no database, never throws.
import type { CheerioAPI } from "cheerio";

import { finish, guard, type IsoDate, type Note, type ParseResult, type SourceText, type Unread } from "../result";
import { loadWholePage, parseCount, parseDottedDate, textOf } from "../html";
import { checkLffTeamPage, findLffTab, type LffTeamExpectation } from "./team-page";

export type LffRosterStats = {
  games: number | null; minutes: number | null; goals: number | null; yellow: number | null; red: number | null;
};
export type LffRosterPlayer = {
  sequence: number; // position of the row among the rows of the players list (group headings count), from 0
  personId: string | null;
  regId: string | null;
  name: SourceText;
  birthDate: IsoDate | null;
  positionGroupText: SourceText | null;
  statusText: SourceText | null;
  stats: LffRosterStats;
};
export type LffOfficial = {
  sequence: number; // position among the people of the tab, from 0
  personId: string | null;
  name: SourceText;
  roleText: SourceText;
  groupText: SourceText;
  birthDate: IsoDate | null;
};
export type LffRoster = {
  cid: string;
  clubId: string;
  teamName: SourceText;
  stageName: SourceText;
  players: LffRosterPlayer[];
  /** null: the page has no «Oficiālās personas» tab (youth pages); []: the tab is there and empty. */
  officials: LffOfficial[] | null;
};

const BIRTH_LABEL = "Dzimšanas datums:";
const STATUS_LABEL = "Spēlētāja statuss:";
const STAT_TITLES: Record<string, keyof LffRosterStats> = {
  "Spēļu skaits": "games", "Minūtes": "minutes", "Vārti": "goals", "Dzeltenā": "yellow", "Sarkanā": "red",
};

function emptyStats(): LffRosterStats {
  return { games: null, minutes: null, goals: null, yellow: null, red: null };
}

function labelled(texts: string[], label: string): string | null {
  const found = texts.find((text) => text.startsWith(label));
  return found === undefined ? null : found.slice(label.length).trim();
}

function readOfficials($: CheerioAPI, unread: Unread[]): LffOfficial[] | null {
  const tab = findLffTab($, { label: "Oficiālās personas" });
  if (!tab) return null;
  const officials: LffOfficial[] = [];
  tab.find(".showBio").each((index, element) => {
    const bio = $(element);
    const birthText = textOf(bio.find("h5").first());
    const birthDate = birthText === "" ? null : parseDottedDate(birthText);
    if (birthText !== "" && birthDate === null) {
      unread.push({ code: "unreadableBirthDate", at: { part: "officials", index }, detail: "h5 is not a date" });
    }
    const list = bio.closest("ul");
    officials.push({
      sequence: index,
      personId: bio.attr("data-id")?.trim() || null,
      name: textOf(bio.find("h3").first()),
      roleText: textOf(bio.find("h4").first()),
      groupText: textOf(list.prevAll("h2").first()),
      birthDate,
    });
  });
  return officials;
}

export function parseLffRoster(html: string, expect: LffTeamExpectation): ParseResult<LffRoster> {
  return guard(() => {
    const $ = loadWholePage(html);
    if ("kind" in $) return $;
    const page = checkLffTeamPage($, expect, "roster");
    if ("kind" in page) return page;

    const container = $('[data-id^="stats_playerslist_"]').first();
    const rows = container.find(".tr").toArray();
    const players: LffRosterPlayer[] = [];
    const unread: Unread[] = [];
    const notes: Note[] = [];
    let statColumns: Map<number, keyof LffRosterStats> = new Map();
    let group: SourceText | null = null;

    rows.forEach((element, index) => {
      const row = $(element);
      const at = { part: "roster" as const, index };
      if (row.hasClass("th1")) {
        statColumns = new Map();
        row.children("div").each((column, cell) => {
          const key = STAT_TITLES[$(cell).find("i[title]").attr("title") ?? ""];
          if (key) statColumns.set(column, key);
        });
        return;
      }
      if (row.hasClass("th2")) {
        group = textOf(row) || null;
        return;
      }
      if (!row.hasClass("player")) {
        unread.push({ code: "unknownRow", at, detail: `class="${(row.attr("class") ?? "").trim()}"` });
        return;
      }
      const descriptions = row.find(".playerData .description > span").toArray().map((span) => textOf($(span)));
      const birthText = labelled(descriptions, BIRTH_LABEL);
      const birthDate = birthText === null ? null : parseDottedDate(birthText);
      if (birthDate === null) {
        unread.push({ code: "unreadableBirthDate", at, detail: birthText === null ? "no birth date label" : "birth date is not a date" });
      }
      const stats = emptyStats();
      row.children("div").each((column, cell) => {
        const key = statColumns.get(column);
        if (!key) return;
        const value = $(cell);
        if (value.find(".nodata").length > 0) return;
        const count = parseCount(textOf(value));
        if (count === null) unread.push({ code: "unknownRow", at, detail: `stat cell ${key} is not a number` });
        else stats[key] = count;
      });
      players.push({
        sequence: index,
        personId: row.attr("data-id")?.trim() || null,
        regId: row.attr("data-reg-id")?.trim() || null,
        name: textOf(row.find(".playerData .name").first()),
        birthDate,
        positionGroupText: group,
        statusText: labelled(descriptions, STATUS_LABEL),
        stats,
      });
    });

    const officials = readOfficials($, unread);
    const data: LffRoster = {
      cid: page.cid, clubId: expect.clubId, teamName: page.teamName, stageName: page.stageName, players, officials,
    };
    return finish(data, unread, notes);
  });
}
