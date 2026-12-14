import assert from "node:assert/strict";
import { test } from "node:test";

import nextConfig from "../next.config";

// Which header rules the site asks Next for; that a running build sends them is checked by hand with curl.

async function rules() {
  return (await nextConfig.headers!()).map((rule) => ({
    source: rule.source,
    host: rule.has?.find((condition) => condition.type === "host")?.value,
    headers: Object.fromEntries(rule.headers.map(({ key, value }) => [key, value])),
  }));
}

test("every address gets nosniff and the referrer policy; only the admin refuses foreign frames", async () => {
  assert.deepEqual(await rules(), [
    {
      source: "/:path*",
      host: undefined,
      headers: { "X-Content-Type-Options": "nosniff", "Referrer-Policy": "strict-origin-when-cross-origin" },
    },
    {
      source: "/admin/:path*",
      host: undefined,
      headers: { "Content-Security-Policy": "frame-ancestors 'self'", "X-Frame-Options": "SAMEORIGIN" },
    },
    { source: "/:path*", host: "test.afaolaine.lv", headers: { "X-Robots-Tag": "noindex, nofollow" } },
  ]);
});
