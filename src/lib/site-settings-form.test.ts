import assert from "node:assert/strict";
import { before, test } from "node:test";

import * as schema from "@/db/schema";

import { applySchema, db } from "../../test/db";

before(async () => {
  await applySchema();
  await db.insert(schema.siteSettings).values({
    id: 1, legalName: "Parauga biedrība", legalAddress: "Parauga iela 1", regNr: "1", bankName: "Parauga banka", bankAccount: "LV00",
    bankCode: "PARALV2X", stadiumAddress: "Stadiona iela 2", phone: "+371 20 000 001", email: "info@fkolaine.com", updatedAt: 0,
  } as typeof schema.siteSettings.$inferInsert);
});

test("the settings form shows the stored e-mail, the one the site shows", async () => {
  const { getSiteSettings } = await import("./site-settings");
  assert.equal((await getSiteSettings()).email, "info@fkolaine.com");
});
