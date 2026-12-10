import assert from "node:assert/strict";
import { AsyncLocalStorage } from "node:async_hooks";
import { before, describe, test } from "node:test";

import { renderToStaticMarkup } from "react-dom/server";

import * as schema from "@/db/schema";

import { applySchema, db } from "../../test/db";

// «Balts uz tumša fona» counts in the homepage's logo strip as it does in the «Sponsori» block.

// Next's data cache is not there outside a request: one that never has an answer reads the database each time.
(globalThis as { AsyncLocalStorage?: unknown }).AsyncLocalStorage = AsyncLocalStorage;
(globalThis as { __incrementalCache?: unknown }).__incrementalCache = {
  generateSimpleCacheKey: (key: string) => key, generateCacheKey: async (key: string) => key, get: async () => null, set: async () => {},
};

before(async () => {
  await applySchema();
  for (const [name, needsWhite] of [["Baltais", true], ["Pelēkais", false]] as const) {
    const [photo] = await db.insert(schema.photos).values({ url: `/uploads/partners/${needsWhite}.png`, width: 100, height: 50, createdAt: 0 }).returning();
    await db.insert(schema.partners).values({ name, photoId: photo.id, size: "lg", needsWhite, createdAt: 0 });
  }
});

describe("the homepage's logo strip", () => {
  test("a ticked logo is drawn white and no logo is inverted unless ticked", async () => {
    const { SponsorsTicker } = await import("./sponsors-ticker");
    const images = renderToStaticMarkup(await SponsorsTicker()).match(/<img[^>]*>/g) ?? [];
    const classOf = (name: string) => images.find((image) => image.includes(`alt="${name}"`))?.match(/class="([^"]*)"/)?.[1].split(" ") ?? [];
    assert.ok(classOf("Baltais").includes("brightness-0") && classOf("Baltais").includes("invert"));
    assert.ok(classOf("Pelēkais").includes("grayscale") && !classOf("Pelēkais").includes("invert"));
  });
});
