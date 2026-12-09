import assert from "node:assert/strict";
import { before, describe, test } from "node:test";

import { eq } from "drizzle-orm";

import * as schema from "@/db/schema";

import { fileExists, journalMark, journalSince, journalSummary, pngFile } from "../../../../../test/admin-content";
import { applySchema, db } from "../../../../../test/db";
import { type Dataset, insertDataset } from "../../../../../test/dataset";
import { formData } from "../../../../../test/form";
import { saveSiteSettings } from "./settings-writes";

// The settings save: footer details, the futsal page text (sports.description, plan §7, required change 2) and the homepage photo all
// go through the write layer as the admin; resetting the homepage photo leaves its file (plan §7, required change 7).

let data: Dataset;
const afterCommit = () => {};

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
  data = await insertDataset(db);
});

describe("saveSiteSettings", () => {
  test("the futsal text is saved through the write layer: one journaled update of the futsal sport (plan §7, required change 2)", async () => {
    const mark = await journalMark();
    const result = await saveSiteSettings(formData({ ...DETAILS, futsalDescription: "<p>Jauns teksts</p>" }), afterCommit);
    assert.deepEqual(result, { ok: null });
    const journal = await journalSince(mark);
    assert.deepEqual(journalSummary(journal), ["sports update"], "unchanged footer details are not rewritten");
    assert.equal(journal[0].actor, "admin");
    assert.equal(journal[0].key, String(data.sports.futsal));
    assert.deepEqual(journal[0].after, { description: "<p>Jauns teksts</p>" });
    assert.equal(await futsalDescription(), "<p>Jauns teksts</p>");
  });

  test("an emptied editor stores no text (the page shows no block); a form without the field leaves it", async () => {
    await saveSiteSettings(formData({ ...DETAILS, futsalDescription: "<p></p>" }), afterCommit);
    assert.equal(await futsalDescription(), null);
    await saveSiteSettings(formData({ ...DETAILS, futsalDescription: "<p>Atkal</p>" }), afterCommit);
    await saveSiteSettings(formData(DETAILS), afterCommit);
    assert.equal(await futsalDescription(), "<p>Atkal</p>");
  });

  test("changed footer details update the single row, journaled as the admin", async () => {
    const mark = await journalMark();
    await saveSiteSettings(formData({ ...DETAILS, phone: "+371 21111111" }), afterCommit);
    const journal = await journalSince(mark);
    assert.deepEqual(journalSummary(journal), ["site_settings update"]);
    assert.equal(journal[0].actor, "admin");
    assert.equal(journal[0].after?.phone, "+371 21111111");
  });

  test("a homepage photo is a home_photos row; resetting it removes the row, the photo and its file stay (plan §7, required change 7)", async () => {
    let mark = await journalMark();
    await saveSiteSettings(formData({ ...DETAILS, phone: "+371 21111111", homepagePhoto: pngFile(1920, 1080) }), afterCommit);
    assert.deepEqual(journalSummary(await journalSince(mark)), ["photos create", "home_photos create"]);
    const [home] = await db.select().from(schema.homePhotos);
    const [photo] = await db.select().from(schema.photos).where(eq(schema.photos.id, home.photoId));

    mark = await journalMark();
    await saveSiteSettings(formData({ ...DETAILS, phone: "+371 21111111", resetHomepagePhoto: "on" }), afterCommit);
    assert.deepEqual(journalSummary(await journalSince(mark)), ["home_photos delete"]);
    assert.ok(fileExists(photo.url));
    assert.equal(await db.$count(schema.photos, eq(schema.photos.id, photo.id)), 1);
  });

  test("a futsal text without a futsal sport is refused and nothing is saved", async () => {
    // The futsal sport's key is fixed in practice; changing it here stands in for a database without that sport.
    await db.update(schema.sports).set({ key: "beach" }).where(eq(schema.sports.id, data.sports.futsal));
    const mark = await journalMark();
    const result = await saveSiteSettings(formData({ ...DETAILS, phone: "+371 22222222", futsalDescription: "<p>Teksts</p>" }), afterCommit);
    assert.deepEqual(result, { error: "Futzāla sporta veids nav atrasts, aprakstu nevar saglabāt." });
    assert.deepEqual(await journalSince(mark), []);
  });
});
