import assert from "node:assert/strict";
import { AsyncLocalStorage } from "node:async_hooks";
import { before, describe, test } from "node:test";

import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";

import * as schema from "@/db/schema";
import { SponsorShowcase } from "@/components/sponsor-showcase";

import { applySchema, db } from "../../test/db";

// The footer and the «Sazināties» button take the phone and e-mail from the site settings.

// Next's data cache is not there outside a request: one that never has an answer reads the database each time. Next
// looks for both when its modules load, so the footer is imported after them.
(globalThis as { AsyncLocalStorage?: unknown }).AsyncLocalStorage = AsyncLocalStorage;
(globalThis as { __incrementalCache?: unknown }).__incrementalCache = {
  generateSimpleCacheKey: (key: string) => key, generateCacheKey: async (key: string) => key, get: async () => null, set: async () => {},
};

before(async () => {
  await applySchema();
  await db.insert(schema.siteSettings).values({
    id: 1, legalName: "Parauga biedrība", legalAddress: "Parauga iela 1", regNr: "1", bankName: "Parauga banka", bankAccount: "LV00",
    bankCode: "PARALV2X", stadiumAddress: "Stadiona iela 2", phone: "+371 20 000 001", email: "birojs@example.lv", updatedAt: 0,
  } as typeof schema.siteSettings.$inferInsert);
});

describe("contacts on every page", () => {
  test("the footer shows and links the stored phone and e-mail", async () => {
    const { SiteFooter } = await import("./site-footer");
    const html = renderToStaticMarkup(await SiteFooter());
    assert.match(html, /href="tel:\+37120000001"[^>]*>\+371 20 000 001</);
    assert.equal(html.split('href="mailto:birojs@example.lv"').length - 1, 2);
    // No number or address written into the footer itself.
    assert.deepEqual([...new Set(html.match(/(?:tel|mailto):[^"]*/g))].sort(), ["mailto:birojs@example.lv", "tel:+37120000001"]);
  });

  test("«Sazināties» writes to the stored e-mail", () => {
    const html = renderToStaticMarkup(createElement(SponsorShowcase, {
      contactEmail: "birojs@example.lv",
      partners: [{ id: 1, name: "Parauga atbalstītājs", logoUrl: "/uploads/a.png", logoWidth: 100, logoHeight: 50, size: "lg", needsWhite: false, websiteUrl: null }],
    }));
    assert.match(html, /href="mailto:birojs@example\.lv"[^>]*>Sazināties</);
  });
});
