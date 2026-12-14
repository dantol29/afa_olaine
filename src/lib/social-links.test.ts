import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { test } from "node:test";

import { FACEBOOK_URL, SOCIAL_PROFILE_URLS, YOUTUBE_URL } from "@/lib/social-links";

const SOURCE_ROOT = path.join(process.cwd(), "src");

test("the club's Facebook page and YouTube channel are the current ones", () => {
  assert.equal(FACEBOOK_URL, "https://www.facebook.com/afaolaine");
  assert.equal(YOUTUBE_URL, "https://www.youtube.com/@AFA_Olaine");
  assert.ok(SOCIAL_PROFILE_URLS.includes(FACEBOOK_URL));
  assert.ok(SOCIAL_PROFILE_URLS.includes(YOUTUBE_URL));
});

test("no file but social-links writes a Facebook page or YouTube channel address of its own", () => {
  const own = path.join(SOURCE_ROOT, "lib/social-links.ts");
  const copies = readdirSync(SOURCE_ROOT, { withFileTypes: true, recursive: true })
    .filter((entry) => entry.isFile() && /\.tsx?$/.test(entry.name) && !entry.name.includes(".test."))
    .map((entry) => path.join(entry.parentPath, entry.name))
    .filter((file) => file !== own && /facebook\.com\/(?!sharer)|youtube\.com\/@/.test(readFileSync(file, "utf8")));
  assert.deepEqual(copies, []);
});
