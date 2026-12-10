import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { test } from "node:test";
import { crc32 as nodeCrc32 } from "node:zlib";

import { unzip } from "../../../test/unzip";
import { buildZip, crc32 } from "./zip";

test("the checksum equals the one of node:zlib", () => {
  const sample = Buffer.from("AFA Olaine — diagnostika, 2026-12-10");
  // zlib.crc32 arrived in Node 22; the installed typings do not know it yet.
  const reference = (nodeCrc32 as unknown as ((data: Buffer) => number) | undefined)?.(sample);
  if (reference !== undefined) assert.equal(crc32(sample), reference);
  assert.equal(crc32(Buffer.from("123456789")), 0xcbf43926, "the standard check value");
});

test("files come back as written, with names in UTF-8, empty and large ones too", async () => {
  const big = Buffer.alloc(300_000, "abc");
  const files = [
    { name: "app.db", data: big },
    { name: "MANIFEST.md", data: Buffer.from("# Žurnāls\n", "utf8") },
    { name: "empty.txt", data: Buffer.alloc(0) },
  ];
  const read = unzip(await buildZip(files));
  assert.deepEqual([...read.keys()], ["app.db", "MANIFEST.md", "empty.txt"]);
  for (const file of files) assert.ok(read.get(file.name)!.equals(file.data), file.name);
});

test("a system unzip accepts the archive (skipped where there is none)", async (context) => {
  const folder = mkdtempSync(path.join(tmpdir(), "zip-test-"));
  try {
    const file = path.join(folder, "bundle.zip");
    writeFileSync(file, await buildZip([{ name: "a.txt", data: Buffer.from("hello") }]));
    const result = spawnSync("unzip", ["-tq", file], { encoding: "utf8" });
    if (result.error) return context.skip("no unzip program");
    assert.equal(result.status, 0, result.stdout + result.stderr);
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
});
