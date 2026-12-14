import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { test } from "node:test";

import { isAdminFile, PUBLIC_IN_ADMIN, scanControls, sizeSignature } from "../../../../../test/control-scan";
import { SIZE_SAMPLES, SKIPPED_SIZES } from "./sizes-data";

// The «Izmēri» section of /admin/stils must show every size the admin's controls come in.

const controls = scanControls();
const key = (kind: string, signature: string) => `${kind} [${signature}]`;

test("every size of an admin control has a sample", () => {
  const shown = new Set(SIZE_SAMPLES.map((sample) => key(sample.kind, sizeSignature(sample.className))));
  const skipped = (file: string, signature: string) => SKIPPED_SIZES.some((skip) => skip.file === file && skip.signature === signature);
  const missing = controls
    .filter((control) => isAdminFile(control.file) && !shown.has(key(control.kind, control.signature)) && !skipped(control.file, control.signature))
    .map((control) => `${key(control.kind, control.signature)} ${control.file}:${control.line}`);
  assert.deepEqual([...new Set(missing)], [], "add a sample to stils/sizes-data.ts, or a reason to SKIPPED_SIZES");
});

test("every sample's class string is still written in the file it names", () => {
  const stale = SIZE_SAMPLES.filter((sample) => !controls.some((control) => control.file === sample.file && control.kind === sample.kind && control.className === sample.className))
    .map((sample) => `${sample.file}: ${sample.className}`);
  assert.deepEqual(stale, []);
});

test("every skipped size is still there and says why", () => {
  for (const skip of SKIPPED_SIZES) {
    assert.ok(controls.some((control) => control.file === skip.file && control.signature === skip.signature), `${skip.file} [${skip.signature}]`);
    assert.ok(skip.reason.trim().length > 10, skip.file);
  }
});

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

// The one height of the admin's controls lives in the shared stylesheet, which the samples cannot prove.
test("the shared heights are the agreed ones, the same at every screen width", () => {
  const css = readFileSync(path.join(process.cwd(), "src/app/globals.css"), "utf8");
  assert.match(css, /\.admin-theme \{ --admin-control: 2\.25rem; --admin-row-control: 1\.75rem; \}/);
  assert.equal(css.match(/--admin-(row-)?control:/g)?.length, 2, "one value each, no other one for a narrow screen");
  assert.doesNotMatch(css, /admin-filter-submit|admin-rows-compact/);
});

test("no admin control is larger on a narrow screen", () => {
  const larger = controls
    .filter((control) => isAdminFile(control.file) && /(^| )(max-sm|max-md):(size|h|w|min-h|min-w|py|p)-/.test(control.className))
    .map((control) => `${control.file}:${control.line}`);
  assert.deepEqual([...new Set(larger)], []);
});
