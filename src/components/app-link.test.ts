import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { test } from "node:test";

// Links must not prefetch (see app-link.tsx): a plain next/link brings back the bursts of requests that get a
// visitor's or the admin's address blocked by the host for about 30 seconds.
const LINK_IMPORT = /from\s+["']next\/link["']/;
const ALLOWED = path.join(process.cwd(), "src/components/app-link.tsx");

test("the site links through AppLink, never next/link directly", () => {
  const files = readdirSync(path.join(process.cwd(), "src"), { withFileTypes: true, recursive: true })
    .filter((entry) => entry.isFile() && /\.tsx?$/.test(entry.name) && !entry.name.endsWith(".test.ts"))
    .map((entry) => path.join(entry.parentPath, entry.name));

  const offenders = files.filter((file) => file !== ALLOWED && LINK_IMPORT.test(readFileSync(file, "utf8")));

  assert.deepEqual(offenders.map((file) => path.relative(process.cwd(), file)), []);
  // Floor under the current count: an empty scan fails.
  assert.ok(files.length > 300, "the scan found the source files");
});
