import assert from "node:assert/strict";
import { before, describe, test } from "node:test";

import { eq } from "drizzle-orm";

import * as schema from "@/db/schema";
import { clubPageBySlug, loadMovedClubPageSlug, loadPublishedClubPage, loadPublishedClubPageById, loadPublishedClubPages } from "@/lib/club-pages-server";
import { withWrite } from "@/lib/write/audit-write";
import { applySchema, db, TEST_ADMIN_ID, insertTestAdmin } from "../../test/db";

// Club pages on schema 1.0.0 look as before (plan §7 "В"): the layout, the photos with alt and caption, and the
// buttons now live in club_pages.layout, club_page_photos and club_page_actions instead of one media text.

const at = { createdAt: Date.UTC(2026, 0, 1), updatedAt: Date.UTC(2026, 2, 1) };

before(async () => {
  await applySchema();
  await insertTestAdmin();
  const page = (values: Partial<typeof schema.clubPages.$inferInsert> & { title: string; slug: string }) =>
    db.insert(schema.clubPages).values({ description: "Īsi.", body: "<p>Teksts.</p>", ...at, ...values }).returning();
  const [history] = await page({ title: "Vēsture", slug: "vesture", layout: "sidebar", displayOrder: 2 });
  await page({ title: "Atbalstītāji", slug: "atbalstitaji", displayOrder: 1 });
  await page({ title: "Akadēmija", slug: "akademija", displayOrder: 2 });
  await page({ title: "Melnraksts", slug: "melnraksts", isPublished: false });
  const photos = await db.insert(schema.photos).values([
    { url: "/uploads/club/a.jpg", ...at },
    { url: "/uploads/club/b.jpg", ...at },
    { url: "https://example.com/c.jpg", ...at },
  ]).returning();
  await db.insert(schema.clubPagePhotos).values([
    { clubPageId: history.id, photoId: photos[2].id, position: 2, ...at },
    { clubPageId: history.id, photoId: photos[0].id, position: 0, alt: "Pirmā komanda", caption: "1995. gads", ...at },
    { clubPageId: history.id, photoId: photos[1].id, position: 1, caption: "Stadions", ...at },
  ]);
  await db.insert(schema.clubPageActions).values([
    { clubPageId: history.id, label: "Rakstīt", href: "mailto:info@example.com", style: "outline", position: 1, ...at },
    { clubPageId: history.id, label: "Pieteikties", href: "https://example.com/forma", newTab: true, position: 0, ...at },
  ]);
});

describe("club pages", () => {
  test("a page keeps its layout, photos (alt, caption) and buttons (style, new tab) in the saved order", async () => {
    const page = await loadPublishedClubPage("vesture");
    assert.ok(page);
    assert.equal(page.title, "Vēsture");
    assert.equal(page.body, "<p>Teksts.</p>");
    assert.equal(page.updatedAt, Date.UTC(2026, 2, 1));
    assert.deepEqual(page.media, {
      layout: "sidebar",
      photos: [
        { src: "/uploads/club/a.jpg", alt: "Pirmā komanda", caption: "1995. gads" },
        { src: "/uploads/club/b.jpg", alt: "", caption: "Stadions" },
        { src: "https://example.com/c.jpg", alt: "", caption: "" },
      ],
      actions: [
        { label: "Pieteikties", href: "https://example.com/forma", style: "primary", newTab: true },
        { label: "Rakstīt", href: "mailto:info@example.com", style: "outline", newTab: false },
      ],
    });
  });

  test("a page without photos or buttons has the default gallery layout and nothing else", async () => {
    assert.deepEqual((await loadPublishedClubPage("akademija"))?.media, { layout: "gallery", photos: [], actions: [] });
  });

  test("a draft is not on the site: neither its page nor the menu", async () => {
    assert.equal(await loadPublishedClubPage("melnraksts"), null);
    assert.equal(await loadPublishedClubPage("nav-tadas"), null);
    assert.deepEqual((await loadPublishedClubPages()).map((page) => page.slug), ["atbalstitaji", "akademija", "vesture"]);
  });
});

describe("what the club page cache is keyed by", () => {
  test("a missing or draft slug never reaches the cached load; a published one reaches it with the page id", async () => {
    const ids: number[] = [];
    const load = async (id: number) => { ids.push(id); return loadPublishedClubPageById(id); };
    assert.equal(await clubPageBySlug("nav-tadas", load), null);
    assert.equal(await clubPageBySlug("melnraksts", load), null);
    assert.deepEqual(ids, []);
    const page = await clubPageBySlug("vesture", load);
    assert.equal(page?.title, "Vēsture");
    const [stored] = await db.select({ id: schema.clubPages.id }).from(schema.clubPages).where(eq(schema.clubPages.slug, "vesture"));
    assert.deepEqual(ids, [stored.id]);
  });

  test("the load by id opens only a published page", async () => {
    const [draft] = await db.select({ id: schema.clubPages.id }).from(schema.clubPages).where(eq(schema.clubPages.slug, "melnraksts"));
    assert.equal(await loadPublishedClubPageById(draft.id), null);
  });
});

describe("a renamed club page", () => {
  const rename = (id: number, values: Partial<typeof schema.clubPages.$inferInsert>) =>
    withWrite({ actor: "admin", userId: TEST_ADMIN_ID, afterCommit: () => {} }, (writer) => writer.update(schema.clubPages, { id }, values));

  test("every old address leads to the current one while the page is published", async () => {
    const [page] = await db.insert(schema.clubPages).values({ title: "Telpas", slug: "pirma", description: "Īsi.", body: "<p>.</p>", ...at }).returning();
    await rename(page.id, { slug: "otra" });
    await rename(page.id, { slug: "tresa" });
    assert.equal(await loadMovedClubPageSlug("pirma"), "tresa");
    assert.equal(await loadMovedClubPageSlug("otra"), "tresa");
    assert.equal(await loadMovedClubPageSlug("nekad-nav-bijusi"), null);
    await rename(page.id, { isPublished: false });
    assert.equal(await loadMovedClubPageSlug("pirma"), null, "a draft is not on the site");
    await rename(page.id, { isPublished: true, slug: "pirma" });
    assert.equal(await loadMovedClubPageSlug("pirma"), null, "renamed back: the address is its own again");
    assert.equal(await loadMovedClubPageSlug("tresa"), "pirma");
  });
});
