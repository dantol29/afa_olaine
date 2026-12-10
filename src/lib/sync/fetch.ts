// Fetchers of source pages for the sync. The real one goes to the network without Next's data cache, one request at a
// time with a pause between them; the map one serves invented pages to tests. Which hosts may be fetched is checked
// by the reader before every request (registry.ts `isAllowedUrl`).
import { existsSync, readdirSync, readFileSync } from "node:fs";
import path from "node:path";

import { loadHtml, trailingIdFromPath } from "@/lib/sync/parsers/html";
import { readLffPageCid } from "@/lib/sync/parsers/lff/team-page";
import type { Fetcher, FetchRequest, FetchResult } from "@/lib/sync/run/deps";

export type { Fetcher, FetchRequest, FetchResult };

/** A source page that does not answer in this time counts as not read. */
export const FETCH_TIMEOUT_MS = 12_000;
/** Pause between two requests of one run, so the source is not loaded by the sync. */
export const POLITE_DELAY_MS = 1_000;
/** A page larger than this is not a games list or a protocol: it is not read (and not kept in memory). */
export const MAX_PAGE_BYTES = 5 * 1024 * 1024;
export const TOO_LARGE_TEXT = "lapa par lielu";
export const REDIRECT_TEXT = "novirzīšana";
/** One more try after a network error or a server error. */
const RETRIES = 1;
const MIN_SERVER_ERROR = 500;
const MIN_REDIRECT = 300;
const MAX_REDIRECT = 399;

class PageTooLargeError extends Error {}

/** The body as text, refused once it passes `limit` bytes (the declared length is checked first, then the stream). */
async function readLimited(response: Response, limit: number): Promise<string> {
  const declared = Number(response.headers.get("content-length"));
  if (Number.isFinite(declared) && declared > limit) throw new PageTooLargeError();
  if (!response.body) return "";
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > limit) {
      await reader.cancel();
      throw new PageTooLargeError();
    }
    chunks.push(value);
  }
  return new TextDecoder().decode(Buffer.concat(chunks));
}

type HttpFetcherOptions = {
  timeoutMs?: number; delayMs?: number; maxBytes?: number; fetchImpl?: typeof fetch; sleep?: (ms: number) => Promise<void>;
};

const realSleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/**
 * The network fetcher: `cache: "no-store"` (Next's fetch cache would serve an hour-old list), a timeout per request,
 * one retry, and requests spaced by POLITE_DELAY_MS. Requests of one fetcher go one after another. Redirects are not
 * followed: the reader checked the host of the address it asked for, not of wherever a redirect leads. A body over
 * MAX_PAGE_BYTES is refused.
 */
export function createHttpFetcher(options: HttpFetcherOptions = {}): Fetcher {
  const { timeoutMs = FETCH_TIMEOUT_MS, delayMs = POLITE_DELAY_MS, maxBytes = MAX_PAGE_BYTES, fetchImpl = fetch, sleep = realSleep } = options;
  let lastStart: number | null = null;
  let queue: Promise<unknown> = Promise.resolve();

  async function once(request: FetchRequest): Promise<FetchResult & { retry?: boolean }> {
    if (lastStart !== null) {
      const wait = lastStart + delayMs - Date.now();
      if (wait > 0) await sleep(wait);
    }
    lastStart = Date.now();
    try {
      const response = await fetchImpl(request.url, {
        cache: "no-store",
        redirect: "manual",
        signal: AbortSignal.timeout(timeoutMs),
        headers: { Accept: request.expect === "json" ? "application/json" : "text/html" },
      });
      if (response.type === "opaqueredirect" || (response.status >= MIN_REDIRECT && response.status <= MAX_REDIRECT)) {
        return { ok: false, error: `${REDIRECT_TEXT}: HTTP ${response.status}` };
      }
      if (!response.ok) return { ok: false, error: `HTTP ${response.status}`, retry: response.status >= MIN_SERVER_ERROR };
      return { ok: true, body: await readLimited(response, maxBytes) };
    } catch (error) {
      if (error instanceof PageTooLargeError) return { ok: false, error: TOO_LARGE_TEXT };
      const name = error instanceof Error ? error.name : "Error";
      return { ok: false, error: name === "TimeoutError" ? "taimauts" : `tīkla kļūda: ${name}`, retry: true };
    }
  }

  return (request) => {
    const turn = queue.then(async (): Promise<FetchResult> => {
      let result = await once(request);
      for (let attempt = 0; attempt < RETRIES && !result.ok && result.retry; attempt++) result = await once(request);
      return result.ok ? { ok: true, body: result.body } : { ok: false, error: result.error };
    });
    queue = turn.catch(() => {});
    return turn;
  };
}

/** A page of the map fetcher: its text, an error (a failed request), or an HTTP status. */
export type MapPage = string | Error | { status: number };

/** Serves pages from a map by address (tests); an address not in the map is "HTTP 404". Records every request. */
export function createMapFetcher(pages: Record<string, MapPage>): Fetcher & { requests: string[] } {
  const requests: string[] = [];
  const fetcher = async (request: FetchRequest): Promise<FetchResult> => {
    requests.push(request.url);
    const page = pages[request.url];
    if (page === undefined) return { ok: false, error: "HTTP 404" };
    if (page instanceof Error) return { ok: false, error: `tīkla kļūda: ${page.message}` };
    if (typeof page === "object") return { ok: false, error: `HTTP ${page.status}` };
    return { ok: true, body: page };
  };
  return Object.assign(fetcher, { requests });
}

const LFF_TEAM_PAGE_MARK = 'data-customid="fixtures"';
const LFF_PROTOCOL_PAGE_MARK = 'data-customid="protokols"';
const LFF_PLAYERS_LIST_ID = /^stats_playerslist_\d+__(\d+)_$/;

/** The club of a saved team page: from its own players list, else the club most often linked in its rows. */
function savedTeamKey(html: string): string | null {
  const $ = loadHtml(html);
  const cid = $ ? readLffPageCid($) : null;
  if (!$ || !cid) return null;
  const fromList = ($('[data-id^="stats_playerslist_"]').first().attr("data-id") ?? "").match(LFF_PLAYERS_LIST_ID)?.[1];
  if (fromList) return `${cid}|${fromList}`;
  const counts = new Map<string, number>();
  $(".fixtures .club a[href*='/klubi/']").each((_, link) => {
    const id = trailingIdFromPath($(link).attr("href")?.split("?")[0]);
    if (id) counts.set(id, (counts.get(id) ?? 0) + 1);
  });
  const best = [...counts].sort((a, b) => b[1] - a[1])[0];
  return best ? `${cid}|${best[0]}` : null;
}

function filesOf(folder: string, suffix: string): string[] {
  if (!existsSync(folder)) return [];
  return readdirSync(folder, { withFileTypes: true })
    .filter((entry) => entry.isFile() && entry.name.endsWith(suffix))
    .map((entry) => path.join(folder, entry.name))
    .sort();
}

const CALENDAR_FILE = /^(?:rmodel_)?calendar_season(\d+)\.json$/;
const VIOLA_GAME_FILE = /^(?:kalendars_|spele_)(\d+)_?\.html$/;
const TRAILING_NUMBER_FILE = /(\d+)\.html$/;

/** What the folder holds that a connection can be made for: team pages (cid and club number) and Viola seasons. */
export type SamplesCatalog = { catalog: { teams: { cid: string; clubId: string }[]; violaSeasons: string[] } };

/**
 * Serves saved real pages from a folder (local runs only; the pages are private and never part of the repository). The
 * folder holds `lff/` (team pages, found by the team number and the club number inside them; protocols there too),
 * `lff-games/` (protocols), `viola/` and `viola-all/` (`calendar_season<N>.json`, `games/<id>.html`). A protocol is found
 * by the number its file name ends with, which is the number at the end of the game's address. The host of an address
 * is not looked at; a page that is not in the folder, and every further page of a paged list, is "HTTP 404".
 */
export function createSamplesFetcher(dir: string): Fetcher & SamplesCatalog & { requests: string[] } {
  const teamPages = new Map<string, string>();
  const protocols = new Map<string, string>();
  const calendars = new Map<string, string>();
  const violaGames = new Map<string, string>();

  for (const file of filesOf(path.join(dir, "lff"), ".html")) {
    const html = readFileSync(file, "utf8");
    if (html.includes(LFF_PROTOCOL_PAGE_MARK)) {
      const number = path.basename(file).match(TRAILING_NUMBER_FILE)?.[1];
      if (number) protocols.set(number, file);
    } else if (html.includes(LFF_TEAM_PAGE_MARK)) {
      const key = savedTeamKey(html);
      if (key && !teamPages.has(key)) teamPages.set(key, file);
    }
  }
  for (const file of filesOf(path.join(dir, "lff-games"), ".html")) {
    const number = path.basename(file).match(TRAILING_NUMBER_FILE)?.[1];
    if (number) protocols.set(number, file);
  }
  for (const folder of ["viola", "viola-all"]) {
    for (const file of filesOf(path.join(dir, folder), ".json")) {
      const season = path.basename(file).match(CALENDAR_FILE)?.[1];
      if (season) calendars.set(season, file);
    }
  }
  for (const file of filesOf(path.join(dir, "viola"), ".html")) {
    const id = path.basename(file).match(VIOLA_GAME_FILE)?.[1];
    if (id) violaGames.set(id, file);
  }
  for (const file of filesOf(path.join(dir, "viola-all", "games"), ".html")) violaGames.set(path.basename(file, ".html"), file);

  function find(address: string): string | undefined {
    let url: URL;
    try {
      url = new URL(address);
    } catch {
      return undefined;
    }
    if (url.pathname === "/rmodel.php") {
      try {
        const state = JSON.parse(url.searchParams.get("state") ?? "") as { filter?: { Season?: unknown } };
        return calendars.get(String(state.filter?.Season));
      } catch {
        return undefined;
      }
    }
    const violaGame = url.pathname.match(/^\/kalendars\/(\d+)\/?$/)?.[1];
    if (violaGame) return violaGames.get(violaGame);
    if (url.pathname.startsWith("/speles/")) return protocols.get(trailingIdFromPath(url.pathname) ?? "");
    if (url.pathname.startsWith("/klubi/") && !url.searchParams.has("pg")) {
      return teamPages.get(`${url.searchParams.get("cid")}|${trailingIdFromPath(url.pathname)}`);
    }
    return undefined;
  }

  const requests: string[] = [];
  const fetcher = async (request: FetchRequest): Promise<FetchResult> => {
    requests.push(request.url);
    const file = find(request.url);
    return file === undefined ? { ok: false, error: "HTTP 404" } : { ok: true, body: readFileSync(file, "utf8") };
  };
  const catalog = {
    teams: [...teamPages.keys()].map((key) => { const [cid, clubId] = key.split("|"); return { cid, clubId }; }),
    violaSeasons: [...calendars.keys()].sort((a, b) => Number(a) - Number(b)),
  };
  return Object.assign(fetcher, { requests, catalog });
}
