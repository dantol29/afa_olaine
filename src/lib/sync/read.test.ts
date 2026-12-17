import assert from "node:assert/strict";
import { describe, test } from "node:test";

import { createMapFetcher } from "@/lib/sync/fetch";
import { MAX_LIST_PAGES, OUTSIDE_SOURCE_CODE, readConnection, readConnectionList } from "@/lib/sync/read";
import type { RequestMeasure } from "@/lib/sync/run/deps";
import { isAllowedUrl, parseViolaTournamentLink, readableLink } from "@/lib/sync/registry";
import { connection } from "../../../test/sync-builders";
import { BLACK_TEAM_URL, CID, CLUBS } from "../../../test/sync-database";
import { lffListPageUrl, lffProtocolPage, lffTeamPage, type PageGame } from "../../../test/sync-pages";
import { readSyncFixture } from "../../../test/sync-fixtures";

// Reading one connection: every page of a paged list, a failed page makes the whole connection unread, protocol pages
// only for the games asked for (a failed one leaves just that game unread), and only from the source's own hosts.

const black = connection();
const game: PageGame = { id: "9001", date: "2026-05-31", time: "10:00", home: CLUBS.black, away: CLUBS.opponent, score: [1, 0], protocol: "/speles/game-9001/" };
const second: PageGame = { ...game, id: "9002", date: "2026-06-06", score: null, protocol: "/speles/game-9002/" };
const page = (games: PageGame[], paging?: { page: number; pages: number }) => lffTeamPage({ cid: CID, club: CLUBS.black, games, paging });

describe("an LFF list", () => {
  test("one page: read whole, roster complete, every protocol skipped", async () => {
    const read = await readConnectionList(black, createMapFetcher({ [BLACK_TEAM_URL]: page([game]) }));
    assert.equal(read.state, "read");
    if (read.state !== "read") return;
    assert.deepEqual([read.list, read.games.map((row) => row.externalId), read.roster?.complete], ["full", ["9001"], true]);
    assert.ok(read.games.every((row) => row.protocol.kind === "skipped"));
  });

  test("a paged list: every other page is fetched in order and the list is whole", async () => {
    const fetcher = createMapFetcher({
      [BLACK_TEAM_URL]: page([game], { page: 1, pages: 3 }),
      [lffListPageUrl(CLUBS.black, CID, 2)]: page([second], { page: 2, pages: 3 }),
      [lffListPageUrl(CLUBS.black, CID, 3)]: page([{ ...second, id: "9003", date: "2026-06-13" }], { page: 3, pages: 3 }),
    });
    const read = await readConnectionList(black, fetcher);
    assert.equal(read.state === "read" && read.list, "full");
    assert.deepEqual(read.state === "read" && read.games.map((row) => row.externalId), ["9001", "9002", "9003"]);
    assert.deepEqual(fetcher.requests, [BLACK_TEAM_URL, lffListPageUrl(CLUBS.black, CID, 2), lffListPageUrl(CLUBS.black, CID, 3)]);
  });

  test("a page of a paged list that fails, or is another team's page, makes the whole connection unread", async () => {
    const failing = await readConnectionList(black, createMapFetcher({
      [BLACK_TEAM_URL]: page([game], { page: 1, pages: 2 }), [lffListPageUrl(CLUBS.black, CID, 2)]: new Error("reset"),
    }));
    assert.deepEqual(failing, { sourceId: black.sourceId, state: "error", error: "lapa 2 nav nolasīta: tīkla kļūda: reset" });
    const foreign = await readConnectionList(black, createMapFetcher({
      [BLACK_TEAM_URL]: page([game], { page: 1, pages: 2 }),
      [lffListPageUrl(CLUBS.black, CID, 2)]: lffTeamPage({ cid: "5999", club: CLUBS.black, games: [second] }),
    }));
    assert.equal(foreign.state, "error");
  });

  test("a list with more pages than a season can have is an error, and its other pages are not fetched", async () => {
    const fetcher = createMapFetcher({ [BLACK_TEAM_URL]: page([game], { page: 1, pages: MAX_LIST_PAGES + 1 }) });
    const read = await readConnectionList(black, fetcher);
    assert.deepEqual(read, { sourceId: black.sourceId, state: "error", error: `par daudz lapu: ${MAX_LIST_PAGES + 1}` });
    assert.deepEqual(fetcher.requests, [BLACK_TEAM_URL]);
  });

  test("an empty list is an error, never «no games»", async () => {
    const read = await readConnectionList(black, createMapFetcher({ [BLACK_TEAM_URL]: page([]) }));
    assert.equal(read.state, "error");
  });

  test("a connection without a usable link is an error without any request", async () => {
    const fetcher = createMapFetcher({});
    const read = await readConnectionList(connection({ links: { team: "https://example.com/klubi/x-1/?cid=1" } }), fetcher);
    assert.deepEqual([read.state, fetcher.requests], ["error", []]);
  });
});

describe("protocol pages", () => {
  test("only the games asked for; a failed page leaves that game unread and the list read", async () => {
    const fetcher = createMapFetcher({
      [BLACK_TEAM_URL]: page([game, second]),
      "https://lff.lv/speles/game-9001/": lffProtocolPage({ cid: CID, date: game.date, time: "10:00", home: CLUBS.black, away: CLUBS.opponent, score: [1, 0], events: [] }),
      "https://lff.lv/speles/game-9002/": { status: 500 },
    });
    const all = await readConnection(black, fetcher, { wantsProtocol: () => true });
    assert.equal(all.state, "read");
    assert.deepEqual(all.state === "read" && all.games.map((row) => row.protocol.kind), ["read", "unread"]);
    const none = await readConnection(black, createMapFetcher({ [BLACK_TEAM_URL]: page([game]) }), { wantsProtocol: () => false });
    assert.deepEqual(none.state === "read" && none.games.map((row) => row.protocol.kind), ["skipped"]);
  });

  test("a protocol page with only a committee decision makes the game technical; a real protocol leaves it as it is", async () => {
    const fetcher = createMapFetcher({
      [BLACK_TEAM_URL]: page([game, second]),
      "https://lff.lv/speles/game-9001/": lffProtocolPage({ cid: CID, date: game.date, time: "10:00", home: CLUBS.black, away: CLUBS.opponent, score: [0, 3], events: [], decision: "LFF DK Lēmums Nr. 26/-01" }),
      "https://lff.lv/speles/game-9002/": lffProtocolPage({ cid: CID, date: second.date, time: "10:00", home: CLUBS.black, away: CLUBS.opponent, score: [1, 0], events: [] }),
    });
    const read = await readConnection(black, fetcher, { wantsProtocol: () => true });
    assert.deepEqual(read.state === "read" && read.games.map((row) => [row.externalId, row.status]), [["9001", "technical"], ["9002", "normal"]]);
  });

  test("an address outside the source's host is not fetched", async () => {
    const fetcher = createMapFetcher({ [BLACK_TEAM_URL]: page([{ ...game, protocol: "https://example.com/speles/game-9001/" }]) });
    const read = await readConnection(black, fetcher, { wantsProtocol: () => true });
    assert.deepEqual(read.state === "read" && read.games[0].protocol, { kind: "unread", reason: "adrese ārpus avota" });
    assert.deepEqual(fetcher.requests, [BLACK_TEAM_URL]);
  });
});

describe("a Viola connection", () => {
  const link = "https://jelgavascempionats.jfcviola.lv/kalendars/?season=9";
  const viola = connection({ type: "viola", links: { tournament: link } });

  test("the tournament link names its host and season; other links are refused", () => {
    assert.deepEqual(parseViolaTournamentLink(link), { origin: "https://jelgavascempionats.jfcviola.lv", seasonId: "9" });
    assert.equal(parseViolaTournamentLink("https://jelgavascempionats.jfcviola.lv/kalendars/"), null);
    assert.equal(readableLink(connection({ type: "viola", links: { tournament: "ftp://x/?season=1" } })), null);
    assert.equal(parseViolaTournamentLink("http://jelgavascempionats.jfcviola.lv/kalendars/?season=9"), null, "https only");
    assert.ok(!isAllowedUrl(viola, "http://jelgavascempionats.jfcviola.lv/kalendars/7/"));
    assert.ok(isAllowedUrl(viola, "https://jelgavascempionats.jfcviola.lv/kalendars/7/"));
    assert.ok(!isAllowedUrl(viola, "https://lff.lv/kalendars/7/"));
    assert.ok(!isAllowedUrl(black, "https://jelgavascempionats.jfcviola.lv/kalendars/7/"));
  });

  test("the season's games answer is read from the tournament's own host", async () => {
    const fetcher = createMapFetcher({});
    const read = await readConnectionList(viola, fetcher);
    assert.equal(read.state, "error");
    assert.match(fetcher.requests[0], /^https:\/\/jelgavascempionats\.jfcviola\.lv\/rmodel\.php\?/);
    const answer = readSyncFixture("viola/calendar-full.json");
    const ok = await readConnectionList(viola, createMapFetcher({ [fetcher.requests[0]]: answer }));
    assert.equal(ok.state, "read");
    assert.ok(ok.state === "read" && ok.games.length > 0 && ok.teams.length > 0 && ok.roster === null);
  });
});

describe("purposes of the requests", () => {
  test("named where each page is asked for; an address outside the source is logged as refused", async () => {
    const measures: RequestMeasure[] = [];
    const observe = (measure: RequestMeasure) => measures.push(measure);
    const lff = createMapFetcher({
      [BLACK_TEAM_URL]: page([game, { ...second, protocol: "https://example.com/speles/game-9002/" }], { page: 1, pages: 2 }),
      [lffListPageUrl(CLUBS.black, CID, 2)]: page([{ ...second, id: "9003", date: "2026-06-13", protocol: null }], { page: 2, pages: 2 }),
    });
    await readConnection(black, lff, { wantsProtocol: () => true }, observe);
    assert.deepEqual(measures.map(({ purpose, outcome, errorCode }) => [purpose, outcome, errorCode]), [
      ["list", "ok", null], ["list_page", "ok", null], ["protocol", "http_error", null], ["protocol", "refused", OUTSIDE_SOURCE_CODE],
    ]);

    measures.length = 0;
    const viola = connection({ type: "viola", links: { tournament: "https://jelgavascempionats.jfcviola.lv/kalendars/?season=9" } });
    const violaFetcher = createMapFetcher({});
    await readConnectionList(viola, violaFetcher, observe);
    assert.deepEqual(measures.map((measure) => measure.purpose), ["viola_list"]);
    const answer = readSyncFixture("viola/calendar-full.json");
    measures.length = 0;
    await readConnection(viola, createMapFetcher({ [violaFetcher.requests[0]]: answer }), { wantsProtocol: (row) => row.protocolUrl !== null }, observe);
    assert.equal(measures[0].purpose, "viola_list");
    assert.ok(measures.length > 1 && measures.slice(1).every((measure) => measure.purpose === "viola_game"));
  });
});
