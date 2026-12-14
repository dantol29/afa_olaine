import assert from "node:assert/strict";
import { before, describe, test } from "node:test";

import { asc, eq } from "drizzle-orm";

import * as schema from "@/db/schema";
import { ORDER_FIELD } from "@/lib/admin-batch-fields";
import { listVersion } from "@/lib/admin-list-order";

import { fileExists, filesIn, journalMark, journalSince, journalSummary, pngFile } from "../../../../../test/admin-content";
import { applySchema, db, TEST_ADMIN_ID, insertTestAdmin } from "../../../../../test/db";
import { insertDataset } from "../../../../../test/dataset";
import { formData } from "../../../../../test/form";
import { deleteClubPage, loadClubPageMedia, readClubPageCircles, saveClubPage, saveClubPageOrder } from "./club-page-writes";

// Club page saves: page, photos (with alt and caption) and buttons are rows of their own, all journaled as the admin;
// an unchanged button or photo is not rewritten; a removed photo keeps its file (plan §7, required change 7).

const afterCommit = () => {};
const by = { userId: TEST_ADMIN_ID, afterCommit };

const FIELDS = { title: "Vēsture", slug: "vesture", description: "Kluba vēsture", body: "<p>Teksts</p>", isPublished: "on" };
const BUTTONS = JSON.stringify([{ label: "Pieteikties", href: "/klubs/pieteikties", style: "primary", newTab: false }]);

before(async () => {
  await applySchema();
  await insertTestAdmin();
  await insertDataset(db);
});

describe("saveClubPage", () => {
  test("create, then edit: only the changed photo detail and the removed photo are written; the file stays", async () => {
    const mark = await journalMark();
    const created = await saveClubPage(null, formData({
      ...FIELDS, imageLayout: "sidebar", actionButtons: BUTTONS,
      images: [pngFile(), pngFile()], newImageAlt: ["Pirmais", "Otrais"], newImageCaption: ["", "Paraksts"],
    }), by);
    assert.ok("ok" in created);
    const journal = await journalSince(mark);
    assert.deepEqual(journalSummary(journal), [
      "club_pages create", "photos create", "photos create", "club_page_photos create", "club_page_photos create", "club_page_actions create",
    ]);
    assert.ok(journal.every((row) => row.actor === "admin"));

    const media = await loadClubPageMedia(created.ok.id, "sidebar");
    assert.deepEqual(media.photos.map((photo) => [photo.alt, photo.caption]), [["Pirmais", ""], ["Otrais", "Paraksts"]]);
    assert.deepEqual(media.actions, [{ label: "Pieteikties", href: "/klubs/pieteikties", style: "primary", newTab: false }]);
    const [first, second] = media.photos;

    const editMark = await journalMark();
    const edited = await saveClubPage(created.ok.id, formData({
      ...FIELDS, imageLayout: "sidebar", actionButtons: BUTTONS,
      removeImages: first.src, [`imageAlt:${second.src}`]: "Otrais", [`imageCaption:${second.src}`]: "Jauns paraksts",
    }), by);
    assert.ok("ok" in edited);
    // updated_at changes on every save; the kept button is not rewritten.
    assert.deepEqual(journalSummary(await journalSince(editMark)), ["club_pages update", "club_page_photos update", "club_page_photos delete"]);
    assert.ok(fileExists(first.src), "the removed photo's file stays");
    const after = await loadClubPageMedia(created.ok.id, "sidebar");
    assert.deepEqual(after.photos, [{ src: second.src, alt: "Otrais", caption: "Jauns paraksts" }]);
    const [page] = await db.select().from(schema.clubPages).where(eq(schema.clubPages.id, created.ok.id));
    assert.equal(page.layout, "sidebar");
  });

  test("a taken slug is refused: nothing is written and the uploaded file is removed again", async () => {
    const before = filesIn("club-pages");
    const mark = await journalMark();
    const result = await saveClubPage(null, formData({ ...FIELDS, actionButtons: "[]", images: [pngFile()], newImageAlt: [""], newImageCaption: [""] }), by);
    assert.deepEqual(result, { error: 'Saite "vesture" jau tiek izmantota.' });
    assert.deepEqual(filesIn("club-pages"), before);
    assert.deepEqual(await journalSince(mark), []);
  });
});

describe("a page's place in the menu", () => {
  const places = async () => (await db.select().from(schema.clubPages).orderBy(asc(schema.clubPages.displayOrder), asc(schema.clubPages.title)))
    .map((page) => [page.slug, page.displayOrder] as const);

  test("a new page stands last, an edit keeps the place, the arrows number all pages from 0", async () => {
    for (const slug of ["treneri", "noteikumi"]) {
      assert.ok("ok" in await saveClubPage(null, formData({ ...FIELDS, title: slug, slug, actionButtons: "[]" }), by));
    }
    const before = await places();
    assert.deepEqual(before.map(([, place]) => place), before.map((_, index) => before[0][1] + index));
    const [first] = await db.select().from(schema.clubPages).where(eq(schema.clubPages.slug, "noteikumi"));
    assert.ok("ok" in await saveClubPage(first.id, formData({ ...FIELDS, title: "Noteikumi", slug: "noteikumi", actionButtons: "[]", displayOrder: "-5" }), by));
    assert.deepEqual(await places(), before);

    const circles = await readClubPageCircles(db);
    const order = [...circles[0].groups.pages].reverse();
    const result = await saveClubPageOrder(formData({ [ORDER_FIELD]: listVersion(circles), "order:pages": order.join() }), by);
    assert.ok("ok" in result, JSON.stringify(result));
    assert.deepEqual((await places()).map(([slug, place]) => [slug, place]), [...before].reverse().map(([slug], index) => [slug, index]));
  });
});

describe("deleteClubPage", () => {
  test("deletes the page with its photo rows and buttons, each journaled; photos and files stay", async () => {
    const [page] = await db.select().from(schema.clubPages).orderBy(asc(schema.clubPages.id));
    const media = await loadClubPageMedia(page.id, page.layout);
    const mark = await journalMark();
    assert.deepEqual(await deleteClubPage(page.id, by), { ok: null });
    assert.deepEqual(journalSummary(await journalSince(mark)), ["club_page_actions delete", "club_page_photos delete", "club_pages delete"]);
    for (const photo of media.photos) {
      assert.ok(fileExists(photo.src));
      assert.equal(await db.$count(schema.photos, eq(schema.photos.url, photo.src)), 1);
    }
  });
});
