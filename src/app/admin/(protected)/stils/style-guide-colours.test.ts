import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { test } from "node:test";

import { BRAND_COLOUR, CLUB_NAVY_COLOUR, CLUB_RED_COLOUR, PAGE_COLOUR } from "@/lib/colours";
import { COLOUR_GROUPS, TECHNICAL_VARIABLES } from "./colour-names";

// Colours have names, one name is one colour, and the names are written once, in globals.css. These tests keep it so:
// the style page lists every name, nothing repaints a name for another screen, and no screen file writes a colour.

const SOURCE_ROOT = path.join(process.cwd(), "src");
const css = readFileSync(path.join(SOURCE_ROOT, "app/globals.css"), "utf8");

const block = (selector: string) => css.match(new RegExp(`\\n${selector} \\{([^}]*)\\}`))?.[1] ?? "";
const NAMES = COLOUR_GROUPS.flatMap((group) => group.items.map((item) => item.name));

test("every colour of :root is on the style page, and every name on the page is in :root and in the theme", () => {
  const rootVariables = [...block(":root").matchAll(/(--[\w-]+):/g)].map((match) => match[1]);
  const listed = [...NAMES.map((name) => `--${name}`), ...TECHNICAL_VARIABLES];
  assert.deepEqual(rootVariables.filter((name) => !listed.includes(name)), [], "add these to colour-names.ts");
  assert.deepEqual(listed.filter((name) => !rootVariables.includes(name)), [], "listed, but not defined in :root");
  assert.deepEqual(NAMES.filter((name) => !css.includes(`--color-${name}: var(--${name});`)), [], "no Tailwind name (@theme inline) for these");
  assert.equal(new Set(NAMES).size, NAMES.length, "a name twice");
  for (const group of COLOUR_GROUPS) for (const item of group.items) assert.equal(item.swatch, `bg-${item.name}`, item.name);
});

test("every colour of :root is a #hex value or another name, so no screen has an unnamed default", () => {
  const unnamed = [...block(":root").matchAll(/(--[\w-]+): ([^;]+);/g)].filter((match) => !["--radius", "--control-sm", "--control-md", "--control-lg", "--control-xl"].includes(match[1]) && !/^(#[0-9a-f]{6}|var\(--[\w-]+\))$/.test(match[2].trim()));
  assert.deepEqual(unnamed.map((match) => match[0]), []);
});

test("the admin theme repaints no colour and no class", () => {
  assert.deepEqual([...block("\\.admin-theme").matchAll(/(--[\w-]+):/g)].map((match) => match[1]).filter((name) => !name.startsWith("--admin-")), []);
  const repaints = [...css.matchAll(/^\.admin-theme \.((?:bg|text|border|divide)-[\w\\/-]+)/gm)].map((match) => match[1]);
  assert.deepEqual(repaints, [], "a class of the site must paint the same colour on every screen");
});

test("the colours that code cannot take from a name are the same as the names", () => {
  const value = (name: string) => css.match(new RegExp(`\\n  --${name}: (#[0-9a-f]{6});`))?.[1];
  assert.equal(PAGE_COLOUR, value("page"));
  assert.equal(BRAND_COLOUR, value("brand"));
  assert.equal(CLUB_RED_COLOUR, value("club-red"));
  assert.equal(CLUB_NAVY_COLOUR, value("club-navy"));
});

/** Files that may hold a colour value, each with its reason. Everything else uses the names of globals.css. */
const MAY_WRITE_COLOURS: Record<string, string> = {
  "lib/colours.ts": "the few colours code cannot take from a name (a phone's bar, a stand-alone page, a stripe in code)",
  "app/admin/(protected)/stils/placeholder.ts": "invented sample pictures drawn as SVG",
  "app/admin/(protected)/stils/style-upload.tsx": "a sample picture drawn as SVG",
};

const FAMILIES = "slate|gray|zinc|neutral|stone|red|rose|amber|yellow|orange|emerald|green|teal|blue|sky|indigo|violet|purple|pink|lime|cyan|fuchsia";
// A class of the default Tailwind palette (bg-slate-400, hover:text-red-600): its name is a hue and a number, and the
// theme can repaint it, so it says nothing true about the colour. The site's own names are used instead.
const PALETTE_CLASS = new RegExp(`(?<![\\w-])(?:text|bg|border|divide|ring|outline|fill|stroke|from|to|via|decoration|accent|shadow|placeholder|caret)-(?:${FAMILIES})-\\d+`);
// Black and white with a see-through part are named by their keywords and need no entry in the list.
const RAW_COLOUR = /#[0-9a-fA-F]{3,8}\b|(?<![\w-])(?:rgba?|hsla?|oklch|oklab|lab|lch)\(\s*(?!0\s*,\s*0\s*,\s*0\s*,|255\s*,\s*255\s*,\s*255\s*,)\d/;

test("no screen file writes a colour value or takes a class of the default palette", () => {
  const files = readdirSync(SOURCE_ROOT, { withFileTypes: true, recursive: true })
    .filter((entry) => entry.isFile() && /\.tsx?$/.test(entry.name) && !entry.name.includes(".test."))
    .map((entry) => path.relative(SOURCE_ROOT, path.join(entry.parentPath, entry.name)).split(path.sep).join("/"));
  const found: string[] = [];
  for (const file of files) {
    const lines = readFileSync(path.join(SOURCE_ROOT, file), "utf8").split("\n");
    lines.forEach((line, index) => {
      const code = line.replace(/\/\/.*$/, "").replace(/\/\*.*?\*\//g, "");
      if (!MAY_WRITE_COLOURS[file] && RAW_COLOUR.test(code)) found.push(`${file}:${index + 1} colour value`);
      if (PALETTE_CLASS.test(code) && !file.endsWith("stils/colour-names.ts")) found.push(`${file}:${index + 1} palette class`);
    });
  }
  assert.deepEqual(found, [], "use a name from globals.css (see /admin/stils)");
  for (const [file, reason] of Object.entries(MAY_WRITE_COLOURS)) assert.ok(files.includes(file) && reason.length > 10, file);
});
