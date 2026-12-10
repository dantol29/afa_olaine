import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { describe, test } from "node:test";

// Writes are asked about in the admin's own window and nowhere else. Read from the sources: there is no DOM here.

const ROOTS = ["src/app/admin/(protected)", "src/components/admin"];
const FILES = ROOTS.flatMap((root) => (readdirSync(root, { recursive: true }) as string[])
  .filter((file) => /\.tsx?$/.test(file) && !file.endsWith(".test.ts"))
  .map((file) => `${root}/${file}`));
const read = (file: string) => readFileSync(file, "utf8");

describe("confirmations", () => {
  test("the browser's confirm is left only where nothing is written", () => {
    const allowed = ["form-copy.tsx", "rich-text-editor.tsx"].map((name) => `src/components/admin/${name}`);
    const found = FILES.filter((file) => /(window\.|(?<![.\w]))confirm\(\s*["'`A-Z_]/.test(read(file)));
    assert.deepEqual(found.sort(), allowed);
  });

  test("the old delete buttons are gone", () => {
    assert.deepEqual(FILES.filter((file) => /(refusable-)?delete-button/.test(read(file))), []);
  });

  // Their writes only remove or find nothing, so no refusal can be provoked; the action still must pass one on.
  test("the content deletes answer with the write's result instead of dropping it", () => {
    for (const [folder, name] of [["jaunumi", "deleteArticle"], ["partners", "deletePartner"], ["events", "deleteEvent"], ["club-pages", "deleteClubPage"]]) {
      const source = read(`src/app/admin/(protected)/${folder}/actions.ts`);
      const body = source.slice(source.indexOf(`export async function ${name}(`)).split("\n}")[0];
      assert.match(body, /Promise<\{ error\?: string \}>/, name);
      assert.match(body, /return "error" in result \? result : \{\};/, name);
    }
  });
});
