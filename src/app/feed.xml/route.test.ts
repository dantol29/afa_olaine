// The news RSS feed on schema 1.0.0 with the invented dataset: articles newest first at their current address
// (/jaunumi/<slug>-<id>), titles and excerpts escaped, the publication date without an invented time.
import assert from "node:assert/strict";
import { before, test } from "node:test";

import * as schema from "@/db/schema";
import { applySchema, db } from "../../../test/db";
import { type Dataset, insertDataset } from "../../../test/dataset";
import { GET } from "./route";

/** SITE_URL in test/setup.ts. */
const SITE = "http://localhost:3000";

let data: Dataset;
let newerId: number;

before(async () => {
  await applySchema();
  data = await insertDataset(db);
  const [newer] = await db.insert(schema.articles).values({
    slug: "kauss-un-varti", title: "Kauss & <vārti>", excerpt: "Fināls \"rīt\".", date: "2026-06-01", category: "Klubs",
    photoId: data.photos.cover, body: "<p>.</p>", createdAt: Date.UTC(2026, 0, 1),
  }).returning();
  newerId = newer.id;
});

test("the feed lists articles newest first at their current addresses, escaped, with the date only", async () => {
  const response = await GET();
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("Content-Type"), "application/rss+xml; charset=utf-8");
  const feed = await response.text();

  const links = [...feed.matchAll(/<item><title>[^<]*<\/title><link>([^<]+)<\/link>/g)].map((match) => match[1]);
  assert.deepEqual(links, [
    `${SITE}/jaunumi/kauss-un-varti-${newerId}`,
    `${SITE}/jaunumi/sezonas-sakums-${data.articles.seasonStart}`,
  ]);
  assert.match(feed, /<title>Kauss &amp; &lt;vārti&gt;<\/title>/);
  assert.match(feed, /<description>Fināls &quot;rīt&quot;\.<\/description>/);
  assert.match(feed, /<dc:date>2026-05-10<\/dc:date>/);
  assert.doesNotMatch(feed, /<pubDate>/, "no time is invented for a date-only publication");
});
