import assert from "node:assert/strict";
import { before, describe, test } from "node:test";

import { eq } from "drizzle-orm";

import * as schema from "@/db/schema";

import { fileExists, journalMark, journalSince, journalSummary, pngFile } from "../../../../../test/admin-content";
import { applySchema, db, TEST_ADMIN_ID, insertTestAdmin } from "../../../../../test/db";
import { insertDataset } from "../../../../../test/dataset";
import { formData } from "../../../../../test/form";
import { deletePartner, savePartner } from "./partner-writes";

// Partner saves: the logo is a photos row with its pixel size; a new logo replaces the link, and neither a new logo
// nor deleting the partner removes the old file (plan §7, required change 7). Every change is journaled as the admin.

const afterCommit = () => {};
const by = { userId: TEST_ADMIN_ID, afterCommit };
const FIELDS = { name: "Jauns partneris", size: "sm", websiteUrl: "https://example.org" };

async function logoOf(partnerId: number) {
  const [row] = await db.select({ photo: schema.photos })
    .from(schema.partners)
    .innerJoin(schema.photos, eq(schema.photos.id, schema.partners.photoId))
    .where(eq(schema.partners.id, partnerId));
  return row.photo;
}

before(async () => {
  await applySchema();
  await insertTestAdmin();
  await insertDataset(db);
});

describe("partners", () => {
  test("create with a logo, replace the logo, delete: journaled as the admin, the logo files stay", async () => {
    let mark = await journalMark();
    const created = await savePartner(null, formData({ ...FIELDS, logo: pngFile(300, 120) }), by);
    assert.ok("ok" in created);
    assert.deepEqual(journalSummary(await journalSince(mark)), ["photos create", "partners create"]);
    const firstLogo = await logoOf(created.ok.id);
    assert.deepEqual([firstLogo.width, firstLogo.height], [300, 120]);

    mark = await journalMark();
    const updated = await savePartner(created.ok.id, formData({ ...FIELDS, needsWhite: "on", logo: pngFile(200, 200) }), by);
    assert.ok("ok" in updated);
    const journal = await journalSince(mark);
    assert.deepEqual(journalSummary(journal), ["photos create", "partners update"]);
    assert.ok(journal.every((row) => row.actor === "admin"));
    assert.ok(fileExists(firstLogo.url), "the replaced logo's file stays");
    const secondLogo = await logoOf(created.ok.id);

    mark = await journalMark();
    assert.deepEqual(await deletePartner(created.ok.id, by), { ok: null });
    assert.deepEqual(journalSummary(await journalSince(mark)), ["partners delete"]);
    assert.ok(fileExists(secondLogo.url), "the deleted partner's logo file stays");
    assert.equal(await db.$count(schema.photos, eq(schema.photos.id, secondLogo.id)), 1);
  });

  test("a new partner needs a logo", async () => {
    assert.deepEqual(await savePartner(null, formData(FIELDS), by), { error: "Logotips ir obligāts." });
  });
});
