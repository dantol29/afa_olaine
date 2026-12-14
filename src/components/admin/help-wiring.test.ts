import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { test } from "node:test";

import { HELP_TEXTS } from "@/lib/admin-help-texts";

// Every help text has to be reachable from a screen: a text nobody shows is either a missing «?» or a leftover.

/** Texts that are on no screen on purpose, each with the reason. */
const DELIBERATELY_UNUSED: Readonly<Record<string, string>> = {};

const SOURCE_ROOT = path.join(process.cwd(), "src");

function screenSources(): string {
  return readdirSync(SOURCE_ROOT, { recursive: true, encoding: "utf8" })
    .filter((file) => /\.tsx?$/.test(file) && !/\.test\.tsx?$/.test(file) && !file.endsWith("admin-help-texts.ts"))
    .map((file) => readFileSync(path.join(SOURCE_ROOT, file), "utf8"))
    // Only files that deal in help: the same words elsewhere (a field name, say) do not count.
    .filter((source) => source.includes("components/admin/help-tip") || source.includes("lib/admin-help-texts"))
    .join("\n");
}

test("every help text is shown somewhere, or listed as deliberately unused", () => {
  const sources = screenSources();
  // A key is written out as a string wherever it is used, whether as topic="…" or in a table of topics.
  const isUsed = (key: string) => sources.includes(`"${key}"`);
  const keys = Object.keys(HELP_TEXTS);

  assert.deepEqual(keys.filter((key) => !isUsed(key) && !(key in DELIBERATELY_UNUSED)), []);
  assert.deepEqual(Object.keys(DELIBERATELY_UNUSED).filter((key) => !keys.includes(key) || isUsed(key)), []);
});
