import assert from "node:assert/strict";
import { test } from "node:test";

import nextConfig from "../next.config";

test("old addresses of pages that moved redirect permanently", async () => {
  const redirects = await nextConfig.redirects!();
  assert.deepEqual(redirects.map(({ source, destination, ...rule }) => [source, destination, "permanent" in rule && rule.permanent]), [
    ["/trenini", "/kalendars", true],
    ["/notikumi/:slug", "/pasakumi/:slug", true],
  ]);
});
