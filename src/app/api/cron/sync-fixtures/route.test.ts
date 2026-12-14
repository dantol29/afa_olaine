import assert from "node:assert/strict";
import { test } from "node:test";

import * as route from "@/app/api/cron/sync-fixtures/route";

// The route itself: only POST exists, and a request without the secret is refused before anything else happens (the
// test environment sets CRON_SECRET; the full behaviour is tested in src/lib/sync/run/cron.test.ts).

const ADDRESS = "http://localhost:3000/api/cron/sync-fixtures";

test("only POST is exported", () => {
  assert.deepEqual(Object.keys(route).filter((name) => /^[A-Z]+$/.test(name)), ["POST"]);
});

test("a request without the secret or with a wrong one is refused with 401", async () => {
  for (const headers of [{} as Record<string, string>, { authorization: "Bearer wrong" }]) {
    const response = await route.POST(new Request(ADDRESS, { method: "POST", headers }));
    assert.equal(response.status, 401);
  }
});
