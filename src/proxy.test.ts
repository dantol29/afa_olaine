import assert from "node:assert/strict";
import { afterEach, beforeEach, describe, test } from "node:test";

import { unstable_doesMiddlewareMatch } from "next/experimental/testing/server";
import { NextRequest } from "next/server";

import { ADMIN_ONLY_VARIABLE } from "@/lib/admin-only";
import { createSessionToken, SESSION_COOKIE_NAME } from "@/lib/auth";
import { config, proxy } from "@/proxy";

function siteRequest(pathname: string, sessionToken?: string, method = "GET") {
  const headers = new Headers();
  if (sessionToken !== undefined) headers.set("cookie", `${SESSION_COOKIE_NAME}=${sessionToken}`);
  return new NextRequest(`http://localhost:3000${pathname}`, { headers, method });
}

function isPassedThrough(response: Response) {
  return response.headers.get("x-middleware-next") === "1";
}

async function assertMaintenancePage(response: Response, label: string) {
  assert.equal(response.status, 503, label);
  assert.equal(response.headers.get("cache-control"), "no-store", label);
  assert.match(response.headers.get("content-type") ?? "", /^text\/html/, label);
  assert.match(await response.text(), /<h1>Apkope<\/h1>/, label);
}

const INVALID_TOKENS = [undefined, "", "garbage", `${Date.now() + 60_000}.forged`];
const PUBLIC_PATHS = ["/", "/jaunumi/1", "/speles/5", "/api/calendar?week=2026-12-07", "/api/search?q=a", "/uploads/photo.jpg", "/feed.xml", "/afaolaine-logo.png"];
const CRON_PATHS = ["/api/cron/sync-fixtures", "/api/cron/sync-top-scorers"];

describe("proxy matcher", () => {
  test("covers pages, API, uploads and public files, but not build files", () => {
    for (const url of ["/", "/admin", "/admin/teams", "/api/calendar", "/api/cron/sync-fixtures", "/uploads/a.jpg", "/hero-logo.png", "/_next/image?url=x"]) {
      assert.ok(unstable_doesMiddlewareMatch({ config, url }), url);
    }
    for (const url of ["/_next/static/chunks/main.js", "/_next/static/css/app.css"]) {
      assert.ok(!unstable_doesMiddlewareMatch({ config, url }), url);
    }
  });
});

describe("admin proxy, mode off", () => {
  beforeEach(() => {
    delete process.env[ADMIN_ONLY_VARIABLE];
  });

  test("sends visitors without a valid session to the login page", async () => {
    for (const token of INVALID_TOKENS) {
      for (const pathname of ["/admin", "/admin/teams", "/admin/jaunumi/1/edit"]) {
        const response = await proxy(siteRequest(pathname, token));
        assert.equal(response.status, 307, `${pathname} with ${token}`);
        assert.equal(response.headers.get("location"), "http://localhost:3000/admin/login");
      }
    }
  });

  test("lets the login page through without a session", async () => {
    assert.ok(isPassedThrough(await proxy(siteRequest("/admin/login"))));
  });

  test("lets a valid session through", async () => {
    assert.ok(isPassedThrough(await proxy(siteRequest("/admin/teams", await createSessionToken(1, 1)))));
  });

  test("leaves the public site, API, uploads and scheduled sync alone", async () => {
    for (const pathname of [...PUBLIC_PATHS, ...CRON_PATHS, "/administrators"]) {
      assert.ok(isPassedThrough(await proxy(siteRequest(pathname))), pathname);
    }
  });

  test("any value other than 1 leaves the mode off", async () => {
    for (const value of ["", "0", "true", "yes"]) {
      process.env[ADMIN_ONLY_VARIABLE] = value;
      assert.ok(isPassedThrough(await proxy(siteRequest("/"))), value);
    }
  });
});

describe("admin proxy, admin-only mode", () => {
  beforeEach(() => {
    process.env[ADMIN_ONLY_VARIABLE] = "1";
  });
  afterEach(() => {
    delete process.env[ADMIN_ONLY_VARIABLE];
  });

  test("a guest gets the 503 maintenance page on the public site, API and uploads", async () => {
    for (const token of INVALID_TOKENS) {
      for (const pathname of PUBLIC_PATHS) {
        await assertMaintenancePage(await proxy(siteRequest(pathname, token)), `${pathname} with ${token}`);
      }
    }
  });

  test("a guest can still open the login page, sign in and load its files", async () => {
    assert.ok(isPassedThrough(await proxy(siteRequest("/admin/login"))));
    assert.ok(isPassedThrough(await proxy(siteRequest("/admin/login", undefined, "POST"))));
    for (const pathname of ["/match-stadium.jpg", "/hero-logo.png", "/_next/static/chunks/main.js"]) {
      assert.ok(isPassedThrough(await proxy(siteRequest(pathname))), pathname);
    }
  });

  test("a guest in the admin area is still sent to the login page", async () => {
    for (const pathname of ["/admin", "/admin/teams"]) {
      const response = await proxy(siteRequest(pathname));
      assert.equal(response.status, 307, pathname);
      assert.equal(response.headers.get("location"), "http://localhost:3000/admin/login");
    }
  });

  test("a signed-in admin sees the whole site, API, uploads and admin area", async () => {
    const token = await createSessionToken(1, 1);
    for (const pathname of [...PUBLIC_PATHS, "/admin", "/admin/teams"]) {
      assert.ok(isPassedThrough(await proxy(siteRequest(pathname, token))), pathname);
    }
  });

  test("scheduled sync gets 503 for everyone, including a signed-in admin", async () => {
    const token = await createSessionToken(1, 1);
    for (const pathname of CRON_PATHS) {
      await assertMaintenancePage(await proxy(siteRequest(pathname)), `${pathname} guest`);
      await assertMaintenancePage(await proxy(siteRequest(pathname, token)), `${pathname} admin`);
    }
  });
});
