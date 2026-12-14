// Runs the page parsers over saved real pages and prints only counts and file numbers: never names, dates of birth
// or club names. The folder comes from AFA_SAMPLES_DIR; without it the script says so and exits cleanly.
// Run: AFA_SAMPLES_DIR=<folder with lff/, lff-games/, viola/ and optionally viola-all/> npm run parse:samples
import { existsSync, readdirSync, readFileSync } from "node:fs";
import path from "node:path";

import { loadHtml, queryParam, trailingIdFromPath } from "../../src/lib/sync/parsers/html";
import { parseLffFixtures } from "../../src/lib/sync/parsers/lff/fixtures";
import { parseLffProtocol } from "../../src/lib/sync/parsers/lff/protocol";
import { parseLffRoster } from "../../src/lib/sync/parsers/lff/roster";
import { readLffPageCid } from "../../src/lib/sync/parsers/lff/team-page";
import type { ParseResult, ListParseResult } from "../../src/lib/sync/parsers/result";
import { parseViolaCalendar, type ViolaCalendarRow } from "../../src/lib/sync/parsers/viola/calendar";
import { parseViolaGame, type ViolaGame } from "../../src/lib/sync/parsers/viola/game";

const SAMPLES_DIR = process.env.AFA_SAMPLES_DIR;
const MAX_SHOWN = 8;
const PAGE_URL = "https://lff.lv/klubi/sample/";

if (!SAMPLES_DIR || !existsSync(SAMPLES_DIR)) {
  console.log("parse:samples: AFA_SAMPLES_DIR is not set or the folder does not exist - skipped");
  process.exit(0);
}

type AnyResult = ParseResult<unknown> | ListParseResult<unknown>;
type Tally = { total: number; kinds: Map<string, number>; codes: Map<string, number>; shown: string[] };

const newTally = (): Tally => ({ total: 0, kinds: new Map(), codes: new Map(), shown: [] });
const bump = (map: Map<string, number>, key: string, by = 1) => map.set(key, (map.get(key) ?? 0) + by);

function record(tally: Tally, label: string, result: AnyResult) {
  tally.total += 1;
  bump(tally.kinds, result.kind);
  if (result.kind === "partial") {
    for (const item of result.unread) bump(tally.codes, `unread:${item.code}`);
    for (const note of result.notes) bump(tally.codes, `note:${note.code}`);
  } else if (result.kind === "ok" || result.kind === "noGames") {
    for (const note of result.notes) bump(tally.codes, `note:${note.code}`);
  }
  if (result.kind === "partial" || result.kind === "failed" || result.kind === "notThisPage") {
    if (tally.shown.length < MAX_SHOWN) {
      const detail = result.kind === "failed" ? `${result.reason}: ${result.detail}`
        : result.kind === "partial" ? result.unread.slice(0, 3).map((item) => `${item.code}@${item.at.part}#${item.at.index} ${item.detail}`).join("; ")
        : "";
      tally.shown.push(`    ${result.kind} ${label} ${detail}`);
    }
  }
}

function printTally(title: string, tally: Tally) {
  const kinds = ["ok", "partial", "noGames", "notThisPage", "failed"].map((kind) => `${kind} ${tally.kinds.get(kind) ?? 0}`).join(", ");
  console.log(`${title.padEnd(22)} ${String(tally.total).padStart(4)} pages: ${kinds}`);
  if (tally.codes.size > 0) console.log(`    codes: ${[...tally.codes].sort().map(([code, n]) => `${code} x${n}`).join(", ")}`);
  for (const line of tally.shown) console.log(line);
}

/** The files of one folder (subfolders are skipped) whose names end with `suffix`, sorted. */
function listFiles(folder: string, suffix: string): string[] {
  const full = path.join(SAMPLES_DIR as string, folder);
  if (!existsSync(full)) return [];
  return readdirSync(full, { withFileTypes: true })
    .filter((entry) => entry.isFile() && entry.name.endsWith(suffix))
    .map((entry) => path.join(full, entry.name))
    .sort();
}
const listHtml = (folder: string) => listFiles(folder, ".html");

// A file is labelled by the number at the end of its name, or by its position when it has none.
const labelOf = (file: string, position: number) => path.basename(file).match(/(\d+)\.html$/)?.[1] ?? `#${position + 1}`;

function protocolExpectation(html: string) {
  const $ = loadHtml(html);
  const cid = $ ? readLffPageCid($) : null;
  const clubId = (selector: string) => trailingIdFromPath($?.(selector).first().attr("href")?.split("?")[0]);
  return { cid: cid ?? "", homeClubId: clubId(".matchHeader .club1 a") ?? null, awayClubId: clubId(".matchHeader .club2 a") ?? null };
}

/** The club of a team page: from its own players list; the 2017 cup page has none, so the club most often linked in its rows. */
function teamExpectation(html: string): { cid: string; clubId: string } | null {
  const $ = loadHtml(html);
  if (!$) return null;
  const cid = readLffPageCid($);
  if (!cid) return null;
  const fromList = ($('[data-id^="stats_playerslist_"]').first().attr("data-id") ?? "").match(/^stats_playerslist_\d+__(\d+)_$/)?.[1];
  if (fromList) return { cid, clubId: fromList };
  const counts = new Map<string, number>();
  $(".fixtures .club a[href*='/klubi/']").each((_, link) => {
    const id = trailingIdFromPath($(link).attr("href")?.split("?")[0]);
    if (id) bump(counts, id);
  });
  const best = [...counts].sort((a, b) => b[1] - a[1])[0];
  return best ? { cid, clubId: best[0] } : null;
}

console.log(`parse:samples  folder: set`);

const fixtures = newTally();
const roster = newTally();
const wrongCid = newTally();
const protocols = newTally();
const notTeamPages: string[] = [];
const eventKinds = new Map<string, number>();
const extra = { players: 0, noBirth: 0, officialsPresent: 0, officialsAbsent: 0, shootouts: 0, kicks: 0, extraTime: 0, noLineups: 0, noBench: 0, noFeed: 0, emptyFeed: 0, refereeRoles: new Map<string, number>() };
const mismatches: string[] = [];
const listScores = new Map<string, { score: unknown; shootout: unknown }>(); // team-page row by data-id
let pagedPages = 0;
let otherPageLinks = 0;

listHtml("lff").forEach((file, position) => {
  const html = readFileSync(file, "utf8");
  const label = labelOf(file, position);
  const hasFixtures = html.includes('data-customid="fixtures"');
  if (html.includes('data-customid="protokols"')) {
    record(protocols, label, parseLffProtocol(html, protocolExpectation(html)));
    return;
  }
  const expectation = teamExpectation(html);
  if (hasFixtures && expectation) {
    const fixturesResult = parseLffFixtures(html, expectation, PAGE_URL);
    record(fixtures, label, fixturesResult);
    if (fixturesResult.kind === "ok" || fixturesResult.kind === "partial") {
      if (fixturesResult.data.otherPages.length > 0) {
        pagedPages += 1;
        otherPageLinks += fixturesResult.data.otherPages.length;
      }
      for (const row of fixturesResult.data.fixtures) {
        if (row.externalId) listScores.set(row.externalId, { score: row.score, shootout: row.shootoutScore });
      }
    }
    const rosterResult = parseLffRoster(html, expectation);
    record(roster, label, rosterResult);
    if (rosterResult.kind === "ok" || rosterResult.kind === "partial") {
      extra.players += rosterResult.data.players.length;
      extra.noBirth += rosterResult.data.players.filter((player) => player.birthDate === null).length;
      if (rosterResult.data.officials === null) extra.officialsAbsent += 1;
      else extra.officialsPresent += 1;
    }
    record(wrongCid, label, parseLffFixtures(html, { ...expectation, cid: String(Number(expectation.cid) + 1) }, PAGE_URL));
  } else {
    // Tournament pages and anything else that is not a team page must be refused, not read.
    const result = expectation ? parseLffFixtures(html, expectation, PAGE_URL) : null;
    notTeamPages.push(`${label}: ${result?.kind ?? "no stage number"}`);
  }
});

const protocolScores = new Map<string, { score: unknown; shootout: unknown }>();
const gameFiles = listHtml("lff-games");
gameFiles.forEach((file, position) => {
  const html = readFileSync(file, "utf8");
  const label = labelOf(file, position);
  const result = parseLffProtocol(html, protocolExpectation(html));
  record(protocols, label, result);
  if (result.kind !== "ok" && result.kind !== "partial") return;
  const data = result.data;
  for (const event of data.events ?? []) bump(eventKinds, event.kind);
  if (data.shootout) {
    extra.shootouts += 1;
    extra.kicks += data.shootout.kicks.length;
  }
  if (data.extraTime) extra.extraTime += 1;
  if (data.lineups === null) extra.noLineups += 1;
  else if (data.lineups.home.concat(data.lineups.away).every((row) => row.isStarter === null)) extra.noBench += 1;
  if (data.events === null) extra.noFeed += 1;
  else if (data.events.length === 0) extra.emptyFeed += 1;
  for (const referee of data.referees) bump(extra.refereeRoles, referee.roleText);
  if (result.notes.some((note) => note.code === "scoreGoalsMismatch")) mismatches.push(label);
  protocolScores.set(label, { score: data.score, shootout: data.shootout?.score ?? null });
});

printTally("LFF fixtures", fixtures);
console.log(`    wrong cid: ${[...wrongCid.kinds].map(([kind, n]) => `${kind} ${n}`).join(", ")} of ${wrongCid.total}`);
console.log(`    not team pages: ${notTeamPages.length === 0 ? "none" : notTeamPages.join(", ")}`);
printTally("LFF roster", roster);
console.log(`    players ${extra.players}, without birth date ${extra.noBirth}, officials tab: present ${extra.officialsPresent}, absent ${extra.officialsAbsent}`);
printTally("LFF protocols", protocols);
console.log(`    events: ${[...eventKinds].sort().map(([kind, n]) => `${kind} ${n}`).join(" - ") || "none"}`);
console.log(`    shootouts ${extra.shootouts} (kicks ${extra.kicks}), extra time ${extra.extraTime}, without lineups ${extra.noLineups}, without bench ${extra.noBench}, without feed ${extra.noFeed}, empty feed ${extra.emptyFeed}`);
console.log(`    referee roles: ${[...extra.refereeRoles].sort().map(([role, n]) => `${role} x${n}`).join(", ") || "none"}`);
console.log(`    score != goals: ${mismatches.length}${mismatches.length > 0 ? ` [${mismatches.join(", ")}]` : ""}`);
// A team page row and the protocol of the same game (data-id = number in the protocol's file name) must agree on the result.
let listCompared = 0;
const listDisagree: string[] = [];
for (const [label, protocolScore] of protocolScores) {
  const row = listScores.get(label);
  if (!row) continue;
  listCompared += 1;
  if (JSON.stringify(row) !== JSON.stringify(protocolScore)) listDisagree.push(label);
}
console.log(`    list vs protocol (score and shootout): compared ${listCompared}, disagree ${listDisagree.length}${listDisagree.length > 0 ? ` [${listDisagree.join(", ")}]` : ""}`);
console.log(`    team pages with a paged games tab: ${pagedPages} (other page links ${otherPageLinks})`);

// Viola: game pages (kalendars_<id>_.html, spele_<id>.html) and the saved answers of the calendar request
// (rmodel_calendar_season<N>.json). Everything else in the folder (shell pages, standings, team page) is not parsed here.
// Sources: viola/ (saved pages) and, when it exists, viola-all/ (calendar_season<N>.json and games/<idGame>.html). A game or a
// season found in both is read once.
type ViolaSource = { file: string; kind: "calendar" | "game" | "other"; id: string };
function violaSources(): ViolaSource[] {
  const sources: ViolaSource[] = [];
  for (const file of listFiles("viola", "")) {
    const name = path.basename(file);
    const season = name.match(/^rmodel_calendar_season(\d+)\.json$/)?.[1];
    if (season) sources.push({ file, kind: "calendar", id: season });
    else sources.push({ file, kind: name.endsWith(".html") ? "game" : "other", id: name.match(/_(\d+)_?\.html$/)?.[1] ?? name });
  }
  for (const file of listFiles("viola-all", ".json")) {
    const season = path.basename(file).match(/^calendar_season(\d+)\.json$/)?.[1];
    if (season) sources.push({ file, kind: "calendar", id: season });
  }
  for (const file of listFiles("viola-all/games", ".html")) sources.push({ file, kind: "game", id: path.basename(file, ".html") });
  return sources;
}

const violaGames = newTally();
const violaWrongSeason = newTally();
const violaCalendars = newTally();
const violaEventKinds = new Map<string, number>();
const violaSkipped: string[] = [];
const calendarRows = new Map<string, ViolaCalendarRow>(); // by "season:idGame"
const parsedGames = new Map<string, { seasonId: string; data: ViolaGame }>(); // by idGame
let calendarGameRows = 0;
const seenViola = new Set<string>();

for (const { file, kind, id } of violaSources()) {
  if (kind === "other") {
    violaSkipped.push("not a page");
    continue;
  }
  const text = readFileSync(file, "utf8");
  if (kind === "game" && !text.includes('class="game_result"')) {
    violaSkipped.push("not a game page");
    continue;
  }
  if (seenViola.has(`${kind}:${id}`)) continue;
  seenViola.add(`${kind}:${id}`);
  if (kind === "calendar") {
    const result = parseViolaCalendar(text, { seasonId: id });
    record(violaCalendars, `season ${id}`, result);
    if (result.kind === "ok" || result.kind === "partial") {
      calendarGameRows += result.data.rows.length;
      for (const row of result.data.rows) if (row.externalId) calendarRows.set(`${id}:${row.externalId}`, row);
    }
    continue;
  }
  const $ = loadHtml(text);
  const link = $?.("div.game_result h1 a[href*='/komandas/']").first().attr("href");
  const seasonId = queryParam(link, "season") ?? "";
  const result = parseViolaGame(text, { seasonId });
  record(violaGames, id, result);
  record(violaWrongSeason, id, parseViolaGame(text, { seasonId: String(Number(seasonId) + 1) }));
  if (result.kind === "ok" || result.kind === "partial") {
    for (const event of result.data.events) bump(violaEventKinds, event.kind);
    parsedGames.set(id, { seasonId, data: result.data });
  }
}

printTally("Viola games", violaGames);
console.log(`    wrong season: ${[...violaWrongSeason.kinds].map(([kind, n]) => `${kind} ${n}`).join(", ") || "none"} of ${violaWrongSeason.total}`);
console.log(`    events: ${[...violaEventKinds].sort().map(([kind, n]) => `${kind} ${n}`).join(" - ") || "none"}; other files not parsed: ${violaSkipped.length}`);
printTally("Viola calendars", violaCalendars);
console.log(`    game rows ${calendarGameRows}, ended ${[...calendarRows.values()].filter((row) => row.ended).length}`);
// A game page and its calendar row describe the same game: they must agree on date, time, teams and score.
let compared = 0;
const disagree: string[] = [];
for (const [label, { seasonId, data }] of parsedGames) {
  const row = calendarRows.get(`${seasonId}:${label}`);
  if (!row) continue;
  compared += 1;
  const same = row.date === data.date && row.time === data.time && row.home.teamId === data.home.teamId && row.away.teamId === data.away.teamId
    && JSON.stringify(row.score) === JSON.stringify(data.score) && row.venueText === data.venueText;
  if (!same) disagree.push(label);
}
console.log(`    game page vs calendar row: compared ${compared}, disagree ${disagree.length}${disagree.length > 0 ? ` [${disagree.join(", ")}]` : ""}`);

console.log(existsSync(path.join(SAMPLES_DIR, "expected")) ? "control examples: folder found, comparison is not implemented yet" : "control examples: no expected/ folder - skipped");
