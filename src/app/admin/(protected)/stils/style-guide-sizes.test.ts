import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { test } from "node:test";

import { isAdminFile, PUBLIC_IN_ADMIN, scanControls } from "../../../../../test/control-scan";

// The sizes of the admin's controls (the rule printed on /admin/stils): one height for each kind, the same at every
// screen width. The page shows no sample per size; these tests hold the rule and keep the list of
// public components that the admin draws complete.

const controls = scanControls();

// Public components an admin file imports: these draw no control of the admin's own (cards and whole pages shown as a
// preview), so their sizes are the public site's.
const PREVIEW_ONLY = [
  "article-view", "club-page-content", "event-card", "event-view", "match-card", "related-articles", "site-ending", "site-header",
];

test("a public component the admin draws is either scanned with the admin or only a preview", () => {
  const files = [...new Set(controls.map((control) => control.file).filter(isAdminFile))];
  const imported = files.flatMap((file) => [...readFileSync(path.join(process.cwd(), "src", file), "utf8").matchAll(/from "@\/components\/(?!admin\/)([^"]+)"/g)].map((match) => match[1]));
  const known = new Set([...PREVIEW_ONLY, ...PUBLIC_IN_ADMIN.map((file) => file.replace(/^components\/|\.tsx$/g, ""))]);
  assert.deepEqual([...new Set(imported)].filter((name) => !known.has(name)).sort(), [], "add to PUBLIC_IN_ADMIN in test/control-scan.ts, or to PREVIEW_ONLY");
});

// The one height of the admin's controls lives in the shared stylesheet, which no sample can prove.
test("the shared heights are the agreed ones, the same at every screen width", () => {
  const css = readFileSync(path.join(process.cwd(), "src/app/globals.css"), "utf8");
  assert.match(css, /\n  --control-sm: 1\.75rem;\n  --control-md: 2\.25rem;\n/);
  assert.equal(css.match(/\n  --control-(sm|md):/g)?.length, 2, "one value each, no other one for a narrow screen");
  assert.doesNotMatch(css, /admin-filter-submit|admin-rows-compact/);
});

test("no admin control is larger on a narrow screen", () => {
  const larger = controls
    .filter((control) => isAdminFile(control.file) && /(^| )(max-sm|max-md):(size|h|w|min-h|min-w|py|p)-/.test(control.className))
    .map((control) => `${control.file}:${control.line}`);
  assert.deepEqual([...new Set(larger)], []);
});
