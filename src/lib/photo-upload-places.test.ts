import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { test } from "node:test";

// Every place the admin uploads a photo goes through the upload window: the forms hold no file input of their own.

const ROOT = path.join(process.cwd(), "src");
const STYLE_PAGE = "app/admin/(protected)/stils/";
const ADMIN = "app/admin/(protected)";

const sources = readdirSync(ROOT, { withFileTypes: true, recursive: true })
  .filter((entry) => entry.isFile() && /\.tsx?$/.test(entry.name) && !entry.name.includes(".test."))
  .map((entry) => path.relative(ROOT, path.join(entry.parentPath, entry.name)).split(path.sep).join("/"))
  .filter((file) => !file.startsWith(STYLE_PAGE));
const read = (file: string) => readFileSync(path.join(ROOT, file), "utf8");

/** Each single-photo field: the form, the field name it sends and the kind of place, which sets the result's size. */
const SINGLE_FIELDS: [file: string, name: string, kind: "wide" | "person" | "logo"][] = [
  [`${ADMIN}/cempionati/[id]/championship-form.tsx`, "\"logo\"", "logo"],
  [`${ADMIN}/partners/[id]/partner-form.tsx`, "\"logo\"", "logo"],
  [`${ADMIN}/pretinieki/[id]/opponent-form.tsx`, "\"logo\"", "logo"],
  [`${ADMIN}/speletaji/[id]/player-form.tsx`, "\"photo\"", "person"],
  [`${ADMIN}/vadiba/[id]/staff-form.tsx`, "\"photo\"", "person"],
  [`${ADMIN}/komandas/[id]/roster-editor.tsx`, "{rowField(key, \"photo\")}", "person"],
  [`${ADMIN}/komandas/[id]/team-form.tsx`, "\"photo\"", "wide"],
  [`${ADMIN}/jaunumi/[id]/article-form.tsx`, "\"image\"", "wide"],
  [`${ADMIN}/events/[id]/event-form.tsx`, "\"image\"", "wide"],
  [`${ADMIN}/site-settings/site-settings-form.tsx`, "\"homepagePhoto\"", "wide"],
];

test("only the upload components hold file inputs", () => {
  assert.deepEqual(sources.filter((file) => /(?<!\[)type="file"/.test(read(file))).sort(), [
    "components/admin/gallery-editor.tsx",
    "components/admin/image-upload.tsx",
    "components/admin/page-photos-editor.tsx",
  ]);
});

test("each single-photo field opens the window with its kind of place", () => {
  for (const [file, name, kind] of SINGLE_FIELDS) {
    const fields = [...read(file).matchAll(/<ImageUploadField\b[^\n]*\/>/g)].map((match) => match[0]);
    assert.equal(fields.length, 1, file);
    assert.ok(fields[0].includes(`name=${name} `), `${file}: ${fields[0]}`);
    assert.ok(fields[0].includes(`kind="${kind}"`), `${file}: ${fields[0]}`);
  }
});

test("a new news article and a new sponsor still cannot be saved without their picture", () => {
  for (const [file] of [SINGLE_FIELDS[1], SINGLE_FIELDS[7]]) {
    assert.match(read(file), /<ImageUploadField\b[^\n]*required=\{props\.mode === "create"\}/, file);
  }
});

test("photos chosen several at once are prepared by the window's rules, never sent as chosen", () => {
  for (const file of ["components/admin/gallery-editor.tsx", "components/admin/page-photos-editor.tsx"]) {
    const code = read(file);
    assert.match(code, /prepareAsIs\(/, file);
    assert.match(code, /useImageUploadWindow\(/, file);
  }
  assert.deepEqual(sources.filter((file) => /client-image-resize/.test(read(file))), []);
});

// A held input takes the focus when the browser points at it; Enter or Space there would open the browser's own
// chooser and put the chosen file in unprepared.
test("an input that holds the files to be sent never opens the browser's chooser itself", () => {
  for (const file of ["components/admin/image-upload.tsx", "components/admin/page-photos-editor.tsx"]) {
    const held = read(file).split("\n").filter((line) => line.includes("className={HELD_FILES_CLASS}"));
    assert.equal(held.length, 1, file);
    assert.match(held[0], /onClick=\{\(event\) => \{ event\.preventDefault\(\); picker\.current\?\.click\(\); \}\}/, file);
  }
});
