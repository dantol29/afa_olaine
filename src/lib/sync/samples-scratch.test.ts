import assert from "node:assert/strict";
import { linkSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, test } from "node:test";

import { scratchRefusal } from "@/lib/sync/samples-scratch";

const root = mkdtempSync(path.join(tmpdir(), "scratch-guard-"));
after(() => rmSync(root, { recursive: true, force: true }));
const source = path.join(root, "source");
mkdirSync(source);
const from = path.join(source, "app.db");
writeFileSync(from, "x");
const WORKING = "sync-samples.db";
const refusal = (scratch: string, source = from) => scratchRefusal({ from: source, scratch, workingFile: path.join(scratch, WORKING) });

test("another folder is fine; no source database means nothing to protect", () => {
  const other = path.join(root, "other");
  mkdirSync(other);
  assert.equal(refusal(other), null);
  assert.equal(refusal(path.join(root, "not-yet-made")), null);
  assert.equal(scratchRefusal({ from: null, scratch: source, workingFile: path.join(source, WORKING) }), null);
});

test("the folder of the source database is refused, also through a symlink to it or to the file", () => {
  assert.match(refusal(source) ?? "", /holds the --from database/);
  const link = path.join(root, "link-to-source");
  symlinkSync(source, link);
  assert.match(refusal(link) ?? "", /holds the --from database/);
  const fileLink = path.join(root, "link-to-file.db");
  symlinkSync(from, fileLink);
  assert.match(refusal(source, fileLink) ?? "", /holds the --from database/);
});

test("a working file that is the source database (hard link) is refused", () => {
  const folder = path.join(root, "hard");
  mkdirSync(folder);
  linkSync(from, path.join(folder, WORKING));
  assert.match(refusal(folder) ?? "", /working file is the --from database/);
});
