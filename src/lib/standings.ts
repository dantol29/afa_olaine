import * as cheerio from "cheerio";
import type { Cheerio } from "cheerio";
import type { AnyNode } from "domhandler";

import { absoluteLffUrl, fetchLffHtml, lffTabScope, normalizeLffText } from "@/lib/lff-fetch";
import { lffClubNumber } from "@/lib/rules/standings-row";

// An LFF league table page, read as it is: every group's table, each row with the club's number from its LFF link.
// Which table and row are ours is not decided here (plan §7, required change 4): rules/standings-row finds them by the
// entry's number and name variants, never by a word in the club name.

/** `clubNumber`: the club's number in its LFF link (shared by all of a club's teams in a sport); null without one. */
export type StandingRow = {
  pos: number; team: string; clubNumber: string | null; logo: string | null; played: number; wins: number;
  draws: number; losses: number; goalsFor: number; goalsAgainst: number;
  goalDiff: number; points: number;
};

function integer(value: string): number | null {
  const match = normalizeLffText(value).replace(/\u2212/g, "-").match(/[+-]?\d+/);
  if (!match) return null;
  const result = Number(match[0]);
  return Number.isSafeInteger(result) ? result : null;
}

function parseTable($: cheerio.CheerioAPI, table: Cheerio<AnyNode>, pageUrl: string): StandingRow[] {
  let candidates: AnyNode[] = table.find(".rankings .tr.row, tbody tr, [class*=ranking] .row").toArray();
  if (candidates.length === 0) {
    candidates = table.find('a[href*="/klubi/"]').map((_, link) =>
      $(link).closest(".tr, tr, li").get(0),
    ).get();
  }

  const result: StandingRow[] = [];
  const seen = new Set<string>();
  for (const candidate of candidates) {
    const row = $(candidate);
    const teamLink = row.find('a[href*="/klubi/"]').first();
    const teamCell = teamLink.closest("div, td");
    const team = normalizeLffText(teamLink.text() || teamCell.find("[class*=name], .title").first().text());
    const teamKey = team.toLocaleLowerCase("lv");
    if (!team || seen.has(teamKey)) continue;

    const cells = row.children("div, td").toArray();
    const teamIndex = cells.findIndex((cell) => cell === teamCell.get(0));
    const pos = integer($(cells[0]).text());
    const values = cells.slice(teamIndex >= 0 ? teamIndex + 1 : 2)
      .map((cell) => integer($(cell).text()))
      .filter((value): value is number => value !== null);
    if (pos === null || values.length < 8) continue;

    seen.add(teamKey);
    const image = teamCell.find("img").first();
    result.push({
      pos, team,
      clubNumber: lffClubNumber(teamLink.attr("href")),
      logo: absoluteLffUrl(image.attr("src") ?? image.attr("data-src"), pageUrl),
      played: values[0], wins: values[1], draws: values[2], losses: values[3],
      goalsFor: values[4], goalsAgainst: values[5], goalDiff: values[6], points: values[7],
    });
  }
  return result;
}

/** Every table on the page (or on its requested tab), in page order; tables without a readable row are left out. */
export function parseStandingsHtml(html: string, pageUrl: string): StandingRow[][] {
  const $ = cheerio.load(html);
  const { scope, requestedTab } = lffTabScope($, pageUrl);
  let tables = scope.find(".competitionTable, table").toArray();
  if (tables.length === 0 && scope.find(".rankings").length) tables = scope.find(".rankings").toArray();

  const parsed = tables.map((table) => parseTable($, $(table), pageUrl)).filter((rows) => rows.length);
  if (parsed.length === 0) {
    throw new Error(`LFF standings layout was not recognized (tables=${tables.length}, club links=${scope.find('a[href*="/klubi/"]').length}, requested tab=${requestedTab ?? "none"})`);
  }
  return parsed;
}

export async function getStandings(url: string): Promise<StandingRow[][]> {
  return parseStandingsHtml(await fetchLffHtml(url, "standings"), url);
}
