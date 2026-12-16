import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { test } from "node:test";

const ADMIN_ROOTS = ["src/app/admin", "src/components/admin"].map((root) => path.join(process.cwd(), root));

// A link inside admin text looks like one at all times: TextLink (or TEXT_LINK_CLASS), never underlined on hover only.
test("no admin link is underlined only on hover", () => {
  const files = ADMIN_ROOTS.flatMap((root) => readdirSync(root, { withFileTypes: true, recursive: true })
    .filter((entry) => entry.isFile() && entry.name.endsWith(".tsx"))
    .map((entry) => path.join(entry.parentPath, entry.name)));

  const offenders = files.filter((file) => /<(AppLink|a)\b[^<]*?hover:underline/.test(readFileSync(file, "utf8").replaceAll("=>", "")));

  assert.deepEqual(offenders.map((file) => path.relative(process.cwd(), file)), []);
});
