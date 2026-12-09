// The checks every LFF team page needs before a tab is read: is this the page we were asked for, and where is the
// tab. The whole page holds all tabs at once, so a tab is always found by its own marker, never by its number.
import type { Cheerio, CheerioAPI } from "cheerio";
import type { AnyNode } from "domhandler";

import { foldText, textOf } from "../html";
import { failed, notThisPage, type Failed, type NotThisPage, type PageIdentity, type SourceText } from "../result";

export type LffTeamExpectation = { cid: string; clubId: string };
export type LffTeamPage = { cid: string; clubId: string | null; teamName: SourceText; stageName: SourceText };

const PLAYERS_LIST = /^stats_playerslist_(\d+)__(\d+)_$/;

/** The stage number LFF writes into the page body: `<div class="content competition_<N>">`. */
export function readLffPageCid($: CheerioAPI): string | null {
  for (const element of $("div.content").toArray()) {
    const match = ($(element).attr("class") ?? "").match(/(?:^|\s)competition_(\d+)(?:\s|$)/);
    if (match) return match[1];
  }
  return null;
}

/** `<li data-customid=…>` or the tab whose caption is `label`; its content block, or null if the tab or block is missing. */
export function findLffTab($: CheerioAPI, tab: { customId: string } | { label: string }): Cheerio<AnyNode> | null {
  const items = $(".tabs li").toArray().filter((item) => {
    if ("customId" in tab) return $(item).attr("data-customid") === tab.customId;
    return foldText(textOf($(item))) === foldText(tab.label);
  });
  if (items.length === 0) return null;
  const contentId = $(items[0]).attr("data-content");
  if (!contentId) return null;
  const content = $("[id]").filter((_, element) => element.attribs.id === contentId).first();
  return content.length > 0 ? content : null;
}

type PlayersListId = { cid: string; clubId: string } | "unreadable" | null;

function readPlayersListId($: CheerioAPI): PlayersListId {
  const container = $('[data-id^="stats_playerslist_"]').first();
  if (container.length === 0) return null;
  const match = (container.attr("data-id") ?? "").match(PLAYERS_LIST);
  return match ? { cid: match[1], clubId: match[2] } : "unreadable";
}

/** Same checks for the fixtures and the roster of a team page (design: «Та ли это страница»). */
export function checkLffTeamPage(
  $: CheerioAPI,
  expect: LffTeamExpectation,
  need: "fixtures" | "roster",
): LffTeamPage | Failed | NotThisPage {
  const expected: PageIdentity = { cid: expect.cid, clubId: expect.clubId };
  const pageCid = readLffPageCid($);
  if (pageCid === null) return failed("layoutUnknown", "no div.content.competition_<cid>");
  const playersList = readPlayersListId($);
  const clubIdOnPage = playersList !== null && playersList !== "unreadable" ? playersList.clubId : null;
  if (pageCid !== expect.cid) return notThisPage(expected, { cid: pageCid, clubId: clubIdOnPage });
  if (playersList === "unreadable") return failed("layoutUnknown", "unreadable data-id of the players list");
  if (playersList && (playersList.cid !== expect.cid || playersList.clubId !== expect.clubId)) {
    return notThisPage(expected, { cid: playersList.cid, clubId: playersList.clubId });
  }
  const hasFixturesTab = findLffTab($, { customId: "fixtures" }) !== null;
  // A tournament page has neither a fixtures tab nor a players list: it is not a team page at all.
  if (!hasFixturesTab && playersList === null) return notThisPage(expected, { cid: pageCid, clubId: null });
  if (need === "fixtures" && !hasFixturesTab) return failed("layoutUnknown", "no fixtures tab");
  if (need === "roster" && playersList === null) return failed("layoutUnknown", "no players list (no roster tab)");
  return {
    cid: pageCid,
    clubId: clubIdOnPage,
    teamName: textOf($(".clubHeader h1").first()),
    stageName: textOf($(".clubHeader h3").first()),
  };
}
