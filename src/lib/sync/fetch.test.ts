import assert from "node:assert/strict";
import { after, describe, test } from "node:test";

import { copyFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

import {
  createHttpFetcher, createMapFetcher, createSamplesFetcher, NETWORK_CODE, POLITE_DELAY_MS, REDIRECT_TEXT, TIMEOUT_CODE, TOO_LARGE_TEXT,
} from "@/lib/sync/fetch";
import type { RequestMeasure } from "@/lib/sync/run/deps";

// The network fetcher without the network: a stand-in `fetch` records what is asked, and a stand-in sleep records the
// pauses, so the rules (no Next cache, one retry, a pause between requests) are checked without waiting.

type Call = { url: string; init: RequestInit };

function fakeNetwork(answers: (Response | Error)[], maxBytes?: number) {
  const calls: Call[] = [];
  const sleeps: number[] = [];
  const fetchImpl = (async (url: string, init: RequestInit) => {
    calls.push({ url, init });
    const answer = answers.shift() ?? new Response("ok");
    if (answer instanceof Error) throw answer;
    return answer;
  }) as unknown as typeof fetch;
  const fetcher = createHttpFetcher({ fetchImpl, maxBytes, sleep: async (ms) => { sleeps.push(ms); } });
  return { fetcher, calls, sleeps };
}

describe("createHttpFetcher", () => {
  test("asks without Next's data cache and returns the body", async () => {
    const { fetcher, calls } = fakeNetwork([new Response("<html></html>")]);
    assert.deepEqual(await fetcher({ url: "https://lff.lv/a", expect: "html", purpose: "other" }), { ok: true, body: "<html></html>" });
    assert.equal(calls[0].init.cache, "no-store");
    assert.ok(calls[0].init.signal instanceof AbortSignal, "a timeout");
  });

  test("one retry after a server error or a network error, none after a client error", async () => {
    const server = fakeNetwork([new Response("", { status: 503 }), new Response("second")]);
    assert.deepEqual(await server.fetcher({ url: "https://lff.lv/a", expect: "html", purpose: "other" }), { ok: true, body: "second" });
    assert.equal(server.calls.length, 2);
    const network = fakeNetwork([new TypeError("reset"), new TypeError("reset")]);
    assert.deepEqual(await network.fetcher({ url: "https://lff.lv/a", expect: "html", purpose: "other" }), { ok: false, error: "tīkla kļūda: TypeError" });
    assert.equal(network.calls.length, 2);
    const missing = fakeNetwork([new Response("", { status: 404 })]);
    assert.deepEqual(await missing.fetcher({ url: "https://lff.lv/a", expect: "html", purpose: "other" }), { ok: false, error: "HTTP 404" });
    assert.equal(missing.calls.length, 1);
  });

  test("a redirect is not followed: the reader checked only the address it asked for", async () => {
    const { fetcher, calls } = fakeNetwork([new Response(null, { status: 302, headers: { Location: "https://example.com/" } })]);
    assert.deepEqual(await fetcher({ url: "https://lff.lv/a", expect: "html", purpose: "other" }), { ok: false, error: `${REDIRECT_TEXT}: HTTP 302` });
    assert.equal(calls[0].init.redirect, "manual");
    assert.equal(calls.length, 1, "not retried");
  });

  test("a page over the size limit is refused, by its declared length or while it streams", async () => {
    const declared = fakeNetwork([new Response("x".repeat(10), { headers: { "Content-Length": "1000" } })], 100);
    assert.deepEqual(await declared.fetcher({ url: "https://lff.lv/a", expect: "html", purpose: "other" }), { ok: false, error: TOO_LARGE_TEXT });
    const chunk = new TextEncoder().encode("y".repeat(60));
    const stream = new ReadableStream<Uint8Array>({ start(controller) { controller.enqueue(chunk); controller.enqueue(chunk); controller.close(); } });
    const streamed = fakeNetwork([new Response(stream)], 100);
    assert.deepEqual(await streamed.fetcher({ url: "https://lff.lv/a", expect: "html", purpose: "other" }), { ok: false, error: TOO_LARGE_TEXT });
    assert.equal(streamed.calls.length, 1, "not retried");
    const fits = fakeNetwork([new Response("ā".repeat(40))], 100);
    assert.deepEqual(await fits.fetcher({ url: "https://lff.lv/a", expect: "html", purpose: "other" }), { ok: true, body: "ā".repeat(40) });
  });

  test("every request, retries included, is reported to the observer: status, outcome, bytes, a short code", async () => {
    const measures: RequestMeasure[] = [];
    const observe = (measure: RequestMeasure) => measures.push(measure);
    const ask = (fetcher: ReturnType<typeof fakeNetwork>["fetcher"], url = "https://lff.lv/speles/a/?cid=1") =>
      fetcher({ url, expect: "html", purpose: "protocol", observe });
    await ask(fakeNetwork([new Response("ā".repeat(10))]).fetcher);
    await ask(fakeNetwork([new Response("", { status: 503 }), new Response("", { status: 404 })]).fetcher);
    const timeout = new Error("aborted");
    timeout.name = "TimeoutError";
    await ask(fakeNetwork([timeout, new TypeError("socket hang up with secret detail")]).fetcher);
    await ask(fakeNetwork([new Response("x", { headers: { "Content-Length": "1000" } })], 100).fetcher);
    await ask(fakeNetwork([new Response(null, { status: 301, headers: { Location: "https://example.com/" } })]).fetcher);
    assert.deepEqual(measures.map(({ outcome, httpStatus, responseBytes, errorCode }) => ({ outcome, httpStatus, responseBytes, errorCode })), [
      { outcome: "ok", httpStatus: 200, responseBytes: 20, errorCode: null },
      { outcome: "http_error", httpStatus: 503, responseBytes: null, errorCode: null },
      { outcome: "http_error", httpStatus: 404, responseBytes: null, errorCode: null },
      { outcome: "network_error", httpStatus: null, responseBytes: null, errorCode: TIMEOUT_CODE },
      { outcome: "network_error", httpStatus: null, responseBytes: null, errorCode: NETWORK_CODE },
      { outcome: "too_large", httpStatus: 200, responseBytes: null, errorCode: null },
      { outcome: "redirect", httpStatus: 301, responseBytes: null, errorCode: null },
    ]);
    for (const measure of measures) {
      assert.equal(measure.purpose, "protocol");
      assert.ok(Number.isInteger(measure.durationMs) && measure.durationMs >= 0);
    }
  });

  test("a page refused while it streams logs the bytes received; refused by its declared length, none", async () => {
    const measures: RequestMeasure[] = [];
    const chunk = new TextEncoder().encode("y".repeat(60));
    const stream = new ReadableStream<Uint8Array>({ start(controller) { controller.enqueue(chunk); controller.enqueue(chunk); controller.close(); } });
    const { fetcher } = fakeNetwork([new Response(stream), new Response("x", { headers: { "Content-Length": "1000" } })], 100);
    for (let index = 0; index < 2; index++) {
      await fetcher({ url: "https://lff.lv/a", expect: "html", purpose: "protocol", observe: (measure) => measures.push(measure) });
    }
    assert.deepEqual(measures.map((measure) => [measure.outcome, measure.responseBytes]), [["too_large", 120], ["too_large", null]]);
  });

  test("requests go one at a time with a pause between them", async () => {
    const { fetcher, calls, sleeps } = fakeNetwork([]);
    await Promise.all([fetcher({ url: "https://lff.lv/1", expect: "html", purpose: "other" }), fetcher({ url: "https://lff.lv/2", expect: "html", purpose: "other" })]);
    assert.deepEqual(calls.map((call) => call.url), ["https://lff.lv/1", "https://lff.lv/2"]);
    assert.equal(sleeps.length, 1);
    assert.ok(sleeps[0] > 0 && sleeps[0] <= POLITE_DELAY_MS);
  });
});

describe("createMapFetcher", () => {
  test("serves pages, errors and statuses, and records every request", async () => {
    const fetcher = createMapFetcher({ a: "body", b: new Error("cut"), c: { status: 503 } });
    assert.deepEqual(await fetcher({ url: "a", expect: "html", purpose: "other" }), { ok: true, body: "body" });
    assert.deepEqual(await fetcher({ url: "b", expect: "html", purpose: "other" }), { ok: false, error: "tīkla kļūda: cut" });
    assert.deepEqual(await fetcher({ url: "c", expect: "html", purpose: "other" }), { ok: false, error: "HTTP 503" });
    assert.deepEqual(await fetcher({ url: "d", expect: "html", purpose: "other" }), { ok: false, error: "HTTP 404" });
    assert.deepEqual(fetcher.requests, ["a", "b", "c", "d"]);
  });

  test("tells the observer about each request as one that took no time", async () => {
    const measures: RequestMeasure[] = [];
    const fetcher = createMapFetcher({ a: "āb", b: new Error("cut"), c: { status: 503 } });
    for (const url of ["a", "b", "c", "d"]) await fetcher({ url, expect: "html", purpose: "list", observe: (measure) => measures.push(measure) });
    assert.deepEqual(measures.map(({ url, outcome, httpStatus, responseBytes, durationMs }) => ({ url, outcome, httpStatus, responseBytes, durationMs })), [
      { url: "a", outcome: "ok", httpStatus: 200, responseBytes: 3, durationMs: 0 },
      { url: "b", outcome: "network_error", httpStatus: null, responseBytes: null, durationMs: 0 },
      { url: "c", outcome: "http_error", httpStatus: 503, responseBytes: null, durationMs: 0 },
      { url: "d", outcome: "http_error", httpStatus: 404, responseBytes: null, durationMs: 0 },
    ]);
  });
});

describe("createSamplesFetcher", () => {
  // The folder is built from the invented test pages under the names the real saved pages have.
  const pages = path.resolve(import.meta.dirname, "../../../test/fixtures/sync");
  const dir = mkdtempSync(path.join(tmpdir(), "samples-"));
  after(() => rmSync(dir, { recursive: true, force: true }));
  for (const folder of ["lff", "lff-games", "viola", "viola-all/games"]) mkdirSync(path.join(dir, folder), { recursive: true });
  copyFileSync(path.join(pages, "lff/team-roster.html"), path.join(dir, "lff/some_team.html"));
  copyFileSync(path.join(pages, "lff/protocol-full.html"), path.join(dir, "lff-games/slug-23536946.html"));
  copyFileSync(path.join(pages, "viola/calendar-full.json"), path.join(dir, "viola-all/calendar_season7.json"));
  writeFileSync(path.join(dir, "viola-all/games/130.html"), "<html>game</html>");
  const fetcher = createSamplesFetcher(dir);
  const calendar = (season: number) => `https://viola.example/rmodel.php?action=mytable&name=calendar&state=${encodeURIComponent(JSON.stringify({ filter: { Season: season } }))}`;

  test("a team page is found by its team number and club number, whatever its file name and the host", async () => {
    assert.deepEqual(fetcher.catalog, { teams: [{ cid: "5001", clubId: "1001" }], violaSeasons: ["7"] });
    const found = await fetcher({ url: "https://lff.lv/klubi/anything-1001/?cid=5001", expect: "html", purpose: "other" });
    assert.equal(found.ok && found.body.includes("stats_playerslist_5001__1001_"), true);
    assert.deepEqual(await fetcher({ url: "https://lff.lv/klubi/anything-1002/?cid=5001", expect: "html", purpose: "other" }), { ok: false, error: "HTTP 404" });
    assert.deepEqual(await fetcher({ url: "https://lff.lv/klubi/anything-1001/?cid=5001&pg=2", expect: "html", purpose: "other" }), { ok: false, error: "HTTP 404" });
  });

  test("a protocol is found by the number at the end of the game's address", async () => {
    const found = await fetcher({ url: "https://lff.lv/speles/home-away-23536946/", expect: "html", purpose: "other" });
    assert.equal(found.ok, true);
    assert.deepEqual(await fetcher({ url: "https://lff.lv/speles/home-away-1/", expect: "html", purpose: "other" }), { ok: false, error: "HTTP 404" });
  });

  test("Viola: the calendar by the season in the request, a game page by its number", async () => {
    assert.equal((await fetcher({ url: calendar(7), expect: "json", purpose: "other" })).ok, true);
    assert.deepEqual(await fetcher({ url: calendar(8), expect: "json", purpose: "other" }), { ok: false, error: "HTTP 404" });
    assert.deepEqual(await fetcher({ url: "https://viola.example/kalendars/130/", expect: "html", purpose: "other" }), { ok: true, body: "<html>game</html>" });
    assert.deepEqual(await fetcher({ url: "https://viola.example/kalendars/131/", expect: "html", purpose: "other" }), { ok: false, error: "HTTP 404" });
    assert.equal(fetcher.requests.length, 9);
  });
});
