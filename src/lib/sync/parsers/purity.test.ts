import assert from "node:assert/strict";
import { readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { describe, test } from "node:test";
import { fileURLToPath } from "node:url";

const PARSERS_DIR = path.dirname(fileURLToPath(import.meta.url));

function sourceFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const full = path.join(dir, name);
    if (statSync(full).isDirectory()) return sourceFiles(full);
    return name.endsWith(".ts") && !name.endsWith(".test.ts") ? [full] : [];
  });
}

describe("the parsers stay pure", () => {
  const files = sourceFiles(PARSERS_DIR);

  test("there are parser sources to check", () => {
    assert.ok(files.length >= 6);
  });

  test("none touches the database, the server-only guard or the network", () => {
    for (const file of files) {
      const code = readFileSync(file, "utf8").replace(/\/\/.*$/gm, "");
      assert.doesNotMatch(code, /@\/lib\/db|server-only|\bfetch\s*\(|fetchLffHtml|XMLHttpRequest/, path.relative(PARSERS_DIR, file));
    }
  });

  test("the only things taken from lff-fetch are the two text helpers", () => {
    for (const file of files) {
      const code = readFileSync(file, "utf8");
      for (const match of code.matchAll(/import\s*\{([^}]*)\}\s*from\s*"@\/lib\/lff-fetch"/g)) {
        const names = match[1].split(",").map((name) => name.trim()).filter(Boolean).sort();
        assert.deepEqual(names, ["absoluteLffUrl", "normalizeLffText"], path.relative(PARSERS_DIR, file));
      }
    }
  });
});
