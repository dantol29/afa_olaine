import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { test } from "node:test";

import {
  ADMIN_BACKGROUNDS, ADMIN_BORDERS, ADMIN_TEXTS, ADMIN_VARIABLES, FONT_WEIGHTS, ROOT_VARIABLES, SKIPPED_COMPONENTS,
  SPACING_STEPS, TEXT_SIZES,
} from "./coverage";

// The style page (/admin/stils) must stay complete: what the site uses is shown there, and a shared component that is
// not has a reason in coverage.ts.

const SOURCE_ROOT = path.join(process.cwd(), "src");
const PAGE_ROOT = path.join(SOURCE_ROOT, "app/admin/(protected)/stils");

const listFiles = (directory: string) =>
  readdirSync(directory, { withFileTypes: true, recursive: true })
    .filter((entry) => entry.isFile() && /\.tsx?$/.test(entry.name) && !entry.name.includes(".test."))
    .map((entry) => path.join(entry.parentPath, entry.name));
const read = (file: string) => readFileSync(file, "utf8");

const pageCode = listFiles(PAGE_ROOT).map(read).join("\n");
const siteCode = listFiles(SOURCE_ROOT).filter((file) => !file.startsWith(PAGE_ROOT)).map(read).join("\n");

/** Class names written anywhere in string literals, without their variants (`sm:`, `hover:`). */
function classTokens(code: string) {
  const literals = [...code.matchAll(/"([^"\n]*)"|`([^`]*)`/g)].map((match) => match[1] ?? match[2]);
  return new Set(literals.flatMap((literal) => literal.split(/\s+/)).map((token) => token.slice(token.lastIndexOf(":") + 1)));
}

const unlisted = (used: Iterable<string>, listed: readonly string[]) => [...used].filter((name) => !listed.includes(name)).sort();

test("every shared component is on the style page or skipped with a reason", () => {
  const root = path.join(SOURCE_ROOT, "components");
  const components = listFiles(root).filter((file) => file.endsWith(".tsx")).map((file) => path.relative(root, file).split(path.sep).join("/"));
  const shown = new Set([...pageCode.matchAll(/^import (?!type )[^;]*?from "@\/components\/([^"]+)";/gm)].map((match) => `${match[1]}.tsx`));
  assert.deepEqual(components.filter((name) => !shown.has(name) && !SKIPPED_COMPONENTS[name]), [], "show these on /admin/stils or add them to SKIPPED_COMPONENTS");
  assert.deepEqual(Object.keys(SKIPPED_COMPONENTS).filter((name) => !components.includes(name)), [], "skipped, but there is no such component");
  assert.deepEqual(Object.keys(SKIPPED_COMPONENTS).filter((name) => shown.has(name)), [], "both shown and skipped");
  for (const [name, reason] of Object.entries(SKIPPED_COMPONENTS)) assert.ok(reason.trim().length > 10, name);
});

test("every text size, weight and spacing step the site uses is listed", () => {
  const tokens = [...classTokens(siteCode)];
  assert.deepEqual(unlisted(tokens.filter((token) => /^text-(xs|sm|base|lg|xl|[2-9]xl|\[[\d.]+(px|rem)\])$/.test(token)), TEXT_SIZES), []);
  assert.deepEqual(unlisted(tokens.filter((token) => /^font-(thin|light|normal|medium|semibold|bold|extrabold|black)$/.test(token)), FONT_WEIGHTS), []);
  const steps = tokens.flatMap((token) => token.match(/^-?(?:p[xytblr]?|m[xytblr]?|gap(?:-[xy])?|space-[xy])-(\d+(?:\.\d+)?)$/)?.[1] ?? []);
  assert.deepEqual(unlisted(new Set(steps), SPACING_STEPS.map(String)), []);
});

test("every icon the site uses is on the style page", () => {
  const names = (code: string) => new Set(
    [...code.matchAll(/import\s*\{([^}]*)\}\s*from\s*"lucide-react"/g)]
      .flatMap((match) => match[1].split(",").map((name) => name.trim()))
      .filter((name) => name && !name.startsWith("type ")),
  );
  assert.deepEqual(unlisted(names(siteCode), [...names(pageCode)]), []);
});

test("every colour variable and repainted class of globals.css is listed", () => {
  const css = read(path.join(SOURCE_ROOT, "app/globals.css"));
  const variables = (selector: string) => {
    const block = css.match(new RegExp(`\\n${selector} \\{([^}]*)\\}`))?.[1];
    assert.ok(block, `no ${selector} block`);
    return [...block.matchAll(/(--[\w-]+):/g)].map((match) => match[1]);
  };
  assert.deepEqual(unlisted(variables(":root"), ROOT_VARIABLES), []);
  assert.deepEqual(unlisted(variables("\\.admin-theme"), ADMIN_VARIABLES), []);
  const repainted = [...css.matchAll(/^\.admin-theme \.((?:bg|text|border)-[\w\\/-]+?)(?=[,\s])/gm)].map((match) => match[1].replace("\\", ""));
  assert.deepEqual(unlisted(repainted, [...ADMIN_BACKGROUNDS, ...ADMIN_TEXTS, ...ADMIN_BORDERS]), []);
});
