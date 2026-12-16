import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { test } from "node:test";

import { CONTROL_SIZES, DISPLAY_SIZES } from "@/lib/sizes";
import { cn } from "@/lib/utils";
import { scanControls } from "../../../../../test/control-scan";

const SOURCE_ROOT = path.join(process.cwd(), "src");
const css = readFileSync(path.join(SOURCE_ROOT, "app/globals.css"), "utf8");

// The few text sizes that are relative to their parent or fluid on purpose; each is a size in the middle of a sentence or a
// heading that follows the screen, not a number of pixels.
const RELATIVE_TEXT = ["text-[0.9em]", "text-[length:max(0.75rem,0.5em)]", "text-[clamp(2.8rem,5vw,5rem)]"];

test("every display size is defined once in globals.css, and only those", () => {
  const defined = [...css.matchAll(/--text-display-(\d+): (\d+)px;/g)];
  assert.deepEqual(defined.map((match) => Number(match[1])), DISPLAY_SIZES);
  assert.deepEqual(defined.filter((match) => match[1] !== match[2]).map((match) => match[0]), [], "the name is the size");
});

test("no text size is a loose number of pixels in a class", () => {
  const files = readdirSync(SOURCE_ROOT, { withFileTypes: true, recursive: true })
    .filter((entry) => entry.isFile() && /\.tsx?$/.test(entry.name) && !entry.name.includes(".test."))
    .map((entry) => path.join(entry.parentPath, entry.name));
  const loose = files.flatMap((file) => [...readFileSync(file, "utf8").matchAll(/(?<![\w-])(?:[\w[\]:&>*-]+:)?text-\[[^\]\s]+\]/g)]
    .map((match) => match[0]).filter((token) => !RELATIVE_TEXT.some((allowed) => token.endsWith(allowed)))
    .map((token) => `${path.relative(SOURCE_ROOT, file)}: ${token}`));
  assert.deepEqual(loose, [], "use text-display-<N> from lib/sizes.ts or text-xs … text-2xl");
});

test("a display size and a colour on one element do not cancel each other", () => {
  assert.equal(cn("text-fg text-display-20"), "text-fg text-display-20");
  assert.equal(cn("text-display-20 text-fg"), "text-display-20 text-fg");
  assert.equal(cn("text-display-20 text-display-24"), "text-display-24");
  assert.equal(cn("text-sm text-display-24"), "text-display-24");
});

test("the four control heights are defined once, with a Tailwind name each", () => {
  const values: Record<string, string> = { sm: "1.75rem", md: "2.25rem", lg: "2.5rem", xl: "3rem" };
  assert.deepEqual(CONTROL_SIZES, Object.keys(values));
  for (const name of CONTROL_SIZES) {
    assert.equal(css.match(new RegExp(`\\n  --control-${name}: ${values[name]};`))?.length, 1, name);
    assert.ok(css.includes(`--spacing-control-${name}: var(--control-${name});`), name);
  }
  assert.equal(cn("h-9 h-control-md"), "h-control-md");
  assert.equal(cn("h-control-md h-control-lg"), "h-control-lg");
  assert.equal(cn("h-control-md w-control-md"), "h-control-md w-control-md");
});

test("no button, field or link has a height from the plain Tailwind scale, only a control name", () => {
  const plain = scanControls().flatMap((control) => control.className.split(/\s+/)
    .filter((token) => /^(?:[\w[\]:&>*-]+:)?(?:h|min-h|size)-(?:7|8|9|10|11|12|14)$/.test(token)).map((token) => `${control.file}:${control.line} ${token}`));
  assert.deepEqual([...new Set(plain)], [], "use h-control-<sm|md|lg|xl> (lib/sizes.ts)");
});
