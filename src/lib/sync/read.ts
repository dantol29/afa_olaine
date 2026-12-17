// Reading one connection from its source: the games list (every page of a paged list), the roster (LFF), and the
// protocol pages of the games the run needs. Network only, no database: which protocols are needed is decided by the
// caller from the snapshot (`wantsProtocol`). A list page that fails makes the whole connection unread; a protocol page
// that fails only leaves that game's protocol unread. Every request is named by its purpose here and, when the caller
// passes an observer, measured for the request log (an address refused before any request is logged as refused).
import { isAllowedUrl, parseViolaTournamentLink, readableLink } from "@/lib/sync/registry";
import { lffProtocolRead, lffRosterRead, normalizeLffFixture, readLffList, statusWithDecision } from "@/lib/sync/normalize/lff";
import { normalizeViolaRow, readViolaList, violaProtocolRead, violaTeams } from "@/lib/sync/normalize/viola";
import { parseLffFixtures, type LffFixturesPage } from "@/lib/sync/parsers/lff/fixtures";
import { parseLffTeamLink } from "@/lib/sync/parsers/lff/link";
import { parseLffProtocol } from "@/lib/sync/parsers/lff/protocol";
import { parseLffRoster } from "@/lib/sync/parsers/lff/roster";
import type { ListParseResult } from "@/lib/sync/parsers/result";
import { parseViolaCalendar, violaCalendarPath } from "@/lib/sync/parsers/viola/calendar";
import { parseViolaGame } from "@/lib/sync/parsers/viola/game";
import type { Fetcher, RequestErrorCode, RequestObserver, RequestPurpose } from "@/lib/sync/run/deps";
import type { Connection, ConnectionRead, ObservedGame, ProtocolRead } from "@/lib/sync/types";

/** More list pages than this is not a team's season: the connection is not read rather than walked page by page. */
export const MAX_LIST_PAGES = 20;

type ReadOk = Extract<ConnectionRead, { state: "read" }>;
type ReadError = Extract<ConnectionRead, { state: "error" }>;

export const OUTSIDE_SOURCE_CODE: RequestErrorCode = "outside_source";

const errorRead = (conn: Connection, error: string): ReadError => ({ sourceId: conn.sourceId, state: "error", error });

/** How pages are asked for: the fetcher and, for the request log, an observer of every request. */
type Reader = { fetcher: Fetcher; observe?: RequestObserver; onListPage?: ListPageListener };

/** Told before each further page of a list: which page is asked for and how many the list has. */
export type ListPageListener = (page: number, pages: number) => void;
/** Told around each protocol page, for the run's progress. */
export type ProtocolListener = { before(game: ObservedGame): void; after(): Promise<void> };

/** The list of one connection with every protocol still "skipped". */
export async function readConnectionList(
  conn: Connection, fetcher: Fetcher, observe?: RequestObserver, onListPage?: ListPageListener,
): Promise<ReadOk | ReadError> {
  const link = readableLink(conn);
  if (link === null) return errorRead(conn, "nav derīgas saites");
  const reader = { fetcher, observe, onListPage };
  return conn.type === "lff" ? readLffConnection(conn, link, reader) : readViolaConnection(conn, link, reader);
}

async function fetchPage(conn: Connection, reader: Reader, url: string, expect: "html" | "json", purpose: RequestPurpose) {
  if (!isAllowedUrl(conn, url)) {
    reader.observe?.({ url, purpose, outcome: "refused", httpStatus: null, durationMs: 0, responseBytes: null, errorCode: OUTSIDE_SOURCE_CODE });
    return { ok: false as const, error: "adrese ārpus avota" };
  }
  return reader.fetcher({ url, expect, purpose, ...(reader.observe ? { observe: reader.observe } : {}) });
}

async function readLffConnection(conn: Connection, link: string, reader: Reader): Promise<ReadOk | ReadError> {
  const expect = parseLffTeamLink(link)!;
  // The roster is read from this same page: there is no request of its own for it.
  const first = await fetchPage(conn, reader, link, "html", "list");
  if (!first.ok) return errorRead(conn, `lapa 1 nav nolasīta: ${first.error}`);
  const firstPage = parseLffFixtures(first.body, expect, link);
  // Every other page of a paged list, in order; any one not read makes the whole list unread.
  const others: ListParseResult<LffFixturesPage>[] = [];
  const otherPages = firstPage.kind === "ok" || firstPage.kind === "partial" ? firstPage.data.otherPages : [];
  if (otherPages.length + 1 > MAX_LIST_PAGES) return errorRead(conn, `par daudz lapu: ${otherPages.length + 1}`);
  for (const [index, url] of otherPages.entries()) {
    reader.onListPage?.(index + 2, otherPages.length + 1);
    const page = await fetchPage(conn, reader, url, "html", "list_page");
    if (!page.ok) return errorRead(conn, `lapa ${index + 2} nav nolasīta: ${page.error}`);
    others.push(parseLffFixtures(page.body, expect, url));
  }
  const list = readLffList(firstPage, others);
  if (list.kind === "error") return errorRead(conn, list.error);
  const roster = lffRosterRead(parseLffRoster(first.body, expect));
  const problems = [...list.problems];
  if (roster === null) problems.push("sastāvs nav nolasīts");
  else if (!roster.complete) problems.push("sastāvs nolasīts daļēji");
  return {
    sourceId: conn.sourceId, state: "read", list: list.list, roster, teams: [], problems,
    games: list.fixtures.map((fixture) => normalizeLffFixture(fixture, conn.sourceId, { kind: "skipped" })),
  };
}

async function readViolaConnection(conn: Connection, link: string, reader: Reader): Promise<ReadOk | ReadError> {
  const { origin, seasonId } = parseViolaTournamentLink(link)!;
  const answer = await fetchPage(conn, reader, `${origin}${violaCalendarPath(seasonId)}`, "json", "viola_list");
  if (!answer.ok) return errorRead(conn, `saraksts nav nolasīts: ${answer.error}`);
  const list = readViolaList(parseViolaCalendar(answer.body, { seasonId }));
  if (list.kind === "error") return errorRead(conn, list.error);
  return {
    sourceId: conn.sourceId, state: "read", list: list.list, roster: null, teams: violaTeams(list.rows), problems: list.problems,
    games: list.rows.map((row) => normalizeViolaRow(row, conn.sourceId, { kind: "skipped" }, origin)),
  };
}

async function readProtocol(conn: Connection, game: ObservedGame, reader: Reader): Promise<ProtocolRead> {
  if (game.protocolUrl === null) return { kind: "skipped" };
  const page = await fetchPage(conn, reader, game.protocolUrl, "html", conn.type === "lff" ? "protocol" : "viola_game");
  if (!page.ok) return { kind: "unread", reason: page.error };
  if (conn.type === "lff") {
    const { cid } = parseLffTeamLink(readableLink(conn)!)!;
    return lffProtocolRead(parseLffProtocol(page.body, { cid, homeClubId: game.home.externalId, awayClubId: game.away.externalId, date: game.date }));
  }
  const { seasonId } = parseViolaTournamentLink(readableLink(conn)!)!;
  return violaProtocolRead(parseViolaGame(page.body, {
    seasonId, ...(game.home.externalId ? { homeTeamId: game.home.externalId } : {}), ...(game.away.externalId ? { awayTeamId: game.away.externalId } : {}),
  }));
}

/**
 * Reads the protocol pages of the games `wantsProtocol` picks, one after another. A game whose page fails gets an
 * unread protocol; the list itself stays read.
 */
export async function readProtocols(
  conn: Connection, read: ReadOk, fetcher: Fetcher, wantsProtocol: (game: ObservedGame) => boolean, observe?: RequestObserver,
  listener?: ProtocolListener,
): Promise<ReadOk> {
  const games: ObservedGame[] = [];
  const reader = { fetcher, observe };
  for (const game of read.games) {
    if (!wantsProtocol(game)) {
      games.push(game);
      continue;
    }
    listener?.before(game);
    const protocol = await readProtocol(conn, game, reader);
    // The list was read without protocols; a protocol that holds only a committee decision makes the game «technical».
    games.push({ ...game, protocol, status: statusWithDecision(game.status, protocol.kind === "read" ? protocol.protocol : null) });
    await listener?.after();
  }
  return { ...read, games };
}

/** The whole read of one connection: the list, then the protocols the caller wants. */
export async function readConnection(
  conn: Connection, fetcher: Fetcher, scope: { wantsProtocol: (game: ObservedGame) => boolean }, observe?: RequestObserver,
): Promise<ConnectionRead> {
  const read = await readConnectionList(conn, fetcher, observe);
  return read.state === "read" ? readProtocols(conn, read, fetcher, scope.wantsProtocol, observe) : read;
}
