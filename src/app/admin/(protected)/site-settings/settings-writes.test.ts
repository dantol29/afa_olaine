import assert from "node:assert/strict";
import { before, describe, test } from "node:test";

import { eq } from "drizzle-orm";

import * as schema from "@/db/schema";

import { fileExists, journalMark, journalSince, journalSummary, pngFile } from "../../../../../test/admin-content";
import { applySchema, db, TEST_ADMIN_ID, insertTestAdmin } from "../../../../../test/db";
import { type Dataset, insertDataset } from "../../../../../test/dataset";
import { formData } from "../../../../../test/form";
import { saveSiteSettings } from "./settings-writes";

// The settings save: footer details and the homepage photo go through the write layer as the admin; resetting the
// homepage photo leaves its file (plan §7, required change 7). The futsal page text is no longer saved here.

let data: Dataset;
const afterCommit = () => {};
const by = { userId: TEST_ADMIN_ID, afterCommit };

const DETAILS = {
  legalName: "Biedrība Parauga klubs", legalAddress: "Parauga iela 1, Olaine", regNr: "40000000000", bankName: "Parauga banka",
  bankAccount: "LV00PARA0000000000000", bankCode: "PARALV22", stadiumAddress: "Parauga iela 1, Olaine", phone: "+371 20000000",
  email: "info@example.com",
};

async function futsalDescription() {
  const [futsal] = await db.select().from(schema.sports).where(eq(schema.sports.id, data.sports.futsal));
  return futsal.description;
}

before(async () => {
  await applySchema();
  await insertTestAdmin();
  data = await insertDataset(db);
});

describe("saveSiteSettings", () => {
  test("a futsal text sent by an old form is ignored: only the Sezonas screen edits the sport description", async () => {
    const mark = await journalMark();
    const result = await saveSiteSettings(formData({ ...DETAILS, futsalDescription: "<p>Jauns teksts</p>" }), by);
    assert.deepEqual(result, { ok: null });
    assert.deepEqual(await journalSince(mark), []);
    assert.equal(await futsalDescription(), "<p>Futzāls ziemā.</p>");
  });

  test("changed footer details update the single row, journaled as the admin", async () => {
    const mark = await journalMark();
    await saveSiteSettings(formData({ ...DETAILS, phone: "+371 21111111" }), by);
    const journal = await journalSince(mark);
    assert.deepEqual(journalSummary(journal), ["site_settings update"]);
    assert.equal(journal[0].actor, "admin");
    assert.equal(journal[0].after?.phone, "+371 21111111");
  });

  test("a homepage photo is a home_photos row; resetting it removes the row, the photo and its file stay (plan §7, required change 7)", async () => {
    let mark = await journalMark();
    await saveSiteSettings(formData({ ...DETAILS, phone: "+371 21111111", homepagePhoto: pngFile(1920, 1080) }), by);
    assert.deepEqual(journalSummary(await journalSince(mark)), ["photos create", "home_photos create"]);
    const [home] = await db.select().from(schema.homePhotos);
    const [photo] = await db.select().from(schema.photos).where(eq(schema.photos.id, home.photoId));

    mark = await journalMark();
    await saveSiteSettings(formData({ ...DETAILS, phone: "+371 21111111", resetHomepagePhoto: "on" }), by);
    assert.deepEqual(journalSummary(await journalSince(mark)), ["home_photos delete"]);
    assert.ok(fileExists(photo.url));
    assert.equal(await db.$count(schema.photos, eq(schema.photos.id, photo.id)), 1);
  });
});
