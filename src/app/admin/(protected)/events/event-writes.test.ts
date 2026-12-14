import assert from "node:assert/strict";
import { before, describe, test } from "node:test";

import { eq } from "drizzle-orm";

import * as schema from "@/db/schema";

import { fileExists, journalMark, journalSince, journalSummary, pngFile } from "../../../../../test/admin-content";
import { applySchema, db, TEST_ADMIN_ID, insertTestAdmin } from "../../../../../test/db";
import { type Dataset, insertDataset } from "../../../../../test/dataset";
import { formData } from "../../../../../test/form";
import { galleryListText, STALE_GALLERY_TEXT } from "@/lib/gallery-list";
import { deleteEvent, saveEvent } from "./event-writes";

// Event saves: journaled as the admin; the place is a venue of the directory, the same venue however it is spelled and
// a new one for a new name (plan §7, required change 12, form side); unlinked or deleted photos keep their files (plan §7, required change 7).

let data: Dataset;
const afterCommit = () => {};
const by = { userId: TEST_ADMIN_ID, afterCommit };

const FIELDS = {
  title: "Kluba sapulce", date: "2026-10-14", startTime: "18:00", endTime: "19:00", location: "Olaines pilsētas stadions",
  galleryList: galleryListText({ base: [], items: [] }),
};
const ONE_NEW_PHOTO = { galleryFiles: [pngFile()], galleryList: galleryListText({ base: [], items: [{ new: 0, caption: "" }] }) };

async function eventRow(eventId: number) {
  const [event] = await db.select().from(schema.events).where(eq(schema.events.id, eventId));
  return event;
}

before(async () => {
  await applySchema();
  await insertTestAdmin();
  data = await insertDataset(db);
});

describe("saveEvent", () => {
  test("a new event at a venue typed another way uses that venue; teams and photos are journaled as the admin", async () => {
    const mark = await journalMark();
    const result = await saveEvent(null, formData({
      ...FIELDS, location: "  OLAINES pilsētas  stadions. ", teamIds: [String(data.teams.main), String(data.teams.footballU15)],
      image: pngFile(), ...ONE_NEW_PHOTO,
    }), by);
    assert.ok("ok" in result);
    const journal = await journalSince(mark);
    assert.deepEqual(journalSummary(journal), [
      "photos create", "events create", "event_teams create", "event_teams create", "photos create", "event_photos create",
    ]);
    assert.ok(journal.every((row) => row.actor === "admin"));
    assert.equal((await eventRow(result.ok.id)).venueId, data.venues.stadium);
    assert.equal(await db.$count(schema.venues), 1, "no second venue for another spelling");
  });

  test("a name no venue has creates the venue ('jauna vieta'), journaled; a similar but different name is a new venue", async () => {
    const mark = await journalMark();
    const result = await saveEvent(null, formData({ ...FIELDS, location: "Olaines pilsētas stadions 2" }), by);
    assert.ok("ok" in result);
    assert.deepEqual(journalSummary(await journalSince(mark)), ["venues create", "events create"]);
    const [venue] = await db.select().from(schema.venues).where(eq(schema.venues.id, (await eventRow(result.ok.id)).venueId));
    assert.equal(venue.name, "Olaines pilsētas stadions 2");
  });

  test("an edit changes only what changed: unchanged teams are not rewritten, a removed team and photo are", async () => {
    const created = await saveEvent(null, formData({
      ...FIELDS, teamIds: [String(data.teams.main), String(data.teams.futsalU15)], image: pngFile(), ...ONE_NEW_PHOTO,
    }), by);
    assert.ok("ok" in created);
    const event = await eventRow(created.ok.id);
    const [image] = await db.select().from(schema.photos).where(eq(schema.photos.id, event.photoId!));
    const [galleryRow] = await db.select().from(schema.eventPhotos).where(eq(schema.eventPhotos.eventId, event.id));
    const [galleryPhoto] = await db.select().from(schema.photos).where(eq(schema.photos.id, galleryRow.photoId));

    const mark = await journalMark();
    const result = await saveEvent(event.id, formData({
      ...FIELDS, teamIds: [String(data.teams.main)], removeImage: "on", galleryList: galleryListText({ base: [galleryRow.id], items: [] }),
    }), by);
    assert.ok("ok" in result);
    const journal = await journalSince(mark);
    assert.deepEqual(journalSummary(journal), ["events update", "event_teams delete", "event_photos delete"]);
    assert.deepEqual(journal[0].after, { photo_id: null });
    assert.ok(fileExists(image.url), "the unlinked main photo's file stays");
    assert.ok(fileExists(galleryPhoto.url), "the unlinked gallery photo's file stays");
    assert.equal(await db.$count(schema.photos, eq(schema.photos.id, image.id)), 1, "the photo row stays");
  });

  test("the gallery: a caption and a new photo before the saved one; another tab's change refuses the save", async () => {
    const created = await saveEvent(null, formData({ ...FIELDS, ...ONE_NEW_PHOTO }), by);
    assert.ok("ok" in created);
    const [row] = await db.select().from(schema.eventPhotos).where(eq(schema.eventPhotos.eventId, created.ok.id));
    const opened = { base: [row.id], items: [{ row: row.id, caption: "" }] };
    const result = await saveEvent(created.ok.id, formData({
      ...FIELDS, galleryFiles: [pngFile()], galleryList: galleryListText({ ...opened, items: [{ new: 0, caption: "Jauns" }, { row: row.id, caption: "Vecais" }] }),
    }), by);
    assert.ok("ok" in result);
    const rows = await db.select().from(schema.eventPhotos).where(eq(schema.eventPhotos.eventId, created.ok.id)).orderBy(schema.eventPhotos.position);
    assert.deepEqual(rows.map((saved) => [saved.id === row.id, saved.caption]), [[false, "Jauns"], [true, "Vecais"]]);

    const mark = await journalMark();
    assert.deepEqual(await saveEvent(created.ok.id, formData({ ...FIELDS, galleryList: galleryListText(opened) }), by), { error: STALE_GALLERY_TEXT });
    assert.deepEqual(await journalSince(mark), []);
  });

  test("«Kopēt»: a new event cannot take the original's gallery rows", async () => {
    const created = await saveEvent(null, formData({ ...FIELDS, ...ONE_NEW_PHOTO }), by);
    assert.ok("ok" in created);
    const [row] = await db.select().from(schema.eventPhotos).where(eq(schema.eventPhotos.eventId, created.ok.id));
    const mark = await journalMark();
    const copy = await saveEvent(null, formData({ ...FIELDS, galleryList: galleryListText({ base: [], items: [{ row: row.id, caption: "" }] }) }), by);
    assert.ok("error" in copy);
    assert.deepEqual(await journalSince(mark), []);
  });

  test("a team deleted meanwhile refuses the save; nothing is written", async () => {
    const mark = await journalMark();
    const result = await saveEvent(null, formData({ ...FIELDS, teamIds: ["999"] }), by);
    assert.deepEqual(result, { error: "Kāda no izvēlētajām komandām vairs nav atrodama." });
    assert.deepEqual(await journalSince(mark), []);
  });
});

describe("deleteEvent", () => {
  test("deletes the event with its team links and gallery rows, each journaled; venue, photos and files stay", async () => {
    const created = await saveEvent(null, formData({ ...FIELDS, teamIds: [String(data.teams.main)], image: pngFile(), ...ONE_NEW_PHOTO }), by);
    assert.ok("ok" in created);
    const event = await eventRow(created.ok.id);
    const [image] = await db.select().from(schema.photos).where(eq(schema.photos.id, event.photoId!));

    const mark = await journalMark();
    assert.deepEqual(await deleteEvent(event.id, by), { ok: null });
    const journal = await journalSince(mark);
    assert.deepEqual(journalSummary(journal), ["event_photos delete", "event_teams delete", "events delete"]);
    assert.ok(journal.every((row) => row.actor === "admin"));
    assert.ok(fileExists(image.url));
    assert.equal(await db.$count(schema.photos, eq(schema.photos.id, image.id)), 1);
    assert.equal(await db.$count(schema.venues, eq(schema.venues.id, data.venues.stadium)), 1);
  });
});
