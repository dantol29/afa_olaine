import assert from "node:assert/strict";
import { before, describe, test } from "node:test";

import { eq } from "drizzle-orm";

import * as schema from "@/db/schema";

import { brokenImageFile, fileExists, filesIn, journalMark, journalSince, journalSummary, placeFile, pngFile } from "../../../../../test/admin-content";
import { applySchema, db, TEST_ADMIN_ID, insertTestAdmin } from "../../../../../test/db";
import { type Dataset, insertDataset } from "../../../../../test/dataset";
import { formData, withFields } from "../../../../../test/form";
import { buildArticlePreview } from "@/lib/article-preview-server";
import { loadArticleGallery } from "@/lib/gallery-server";
import { composeGallery, galleryListText, type GalleryListValue, parseGalleryList, STALE_GALLERY_TEXT } from "@/lib/gallery-list";
import { deleteArticle, saveArticle } from "./article-writes";

// The news saves go through the write layer as the admin (every row journaled) and never delete a photo file
// (plan §7, required change 7): a replaced cover, an emptied gallery and a deleted article leave their photos and files in place.

let data: Dataset;
let resets = 0;
const afterCommit = () => {
  resets += 1;
};
const by = { userId: TEST_ADMIN_ID, afterCommit };

const FIELDS = {
  title: "Jauna sezona",
  excerpt: "Sākas treniņi.",
  date: "2026-08-01",
  category: "Klubs",
  authorStaffId: "",
  body: "<p>Teksts</p>",
  galleryList: galleryListText({ base: [], items: [] }),
};

/** The article's gallery rows now, in order. */
async function galleryRows(articleId: number) {
  return db.select().from(schema.articlePhotos).where(eq(schema.articlePhotos.articleId, articleId))
    .orderBy(schema.articlePhotos.position, schema.articlePhotos.id);
}

/** The list a form opened now would send unchanged. */
async function openedList(articleId: number): Promise<GalleryListValue> {
  const rows = await galleryRows(articleId);
  return { base: rows.map((row) => row.id), items: rows.map((row) => ({ row: row.id, caption: row.caption ?? "" })) };
}

async function photoUrl(photoId: number) {
  const [photo] = await db.select({ url: schema.photos.url }).from(schema.photos).where(eq(schema.photos.id, photoId));
  return photo?.url;
}

before(async () => {
  await applySchema();
  await insertTestAdmin();
  data = await insertDataset(db);
  placeFile("/uploads/players/paraugs-a.png");
  placeFile("/uploads/news/sezonas-sakums.jpg");
});

describe("saveArticle", () => {
  test("a new article with cover and gallery: photo rows, article and gallery rows, all journaled as the admin", async () => {
    const mark = await journalMark();
    resets = 0;
    const result = await saveArticle(null, formData({
      ...FIELDS, authorStaffId: String(data.staff.coach),
      image: pngFile(1600, 900), galleryFiles: [pngFile(), pngFile()],
      galleryList: galleryListText({ base: [], items: [{ new: 0, caption: "" }, { new: 1, caption: "" }] }),
    }), by);
    assert.ok("ok" in result);
    const journal = await journalSince(mark);
    assert.deepEqual(journalSummary(journal), [
      "photos create", "articles create", "photos create", "photos create", "article_photos create", "article_photos create",
    ]);
    assert.ok(journal.every((row) => row.actor === "admin"));
    assert.equal(resets, 1, "the public pages are reset once, after the commit");

    const [article] = await db.select().from(schema.articles).where(eq(schema.articles.id, result.ok.id));
    assert.equal(article.slug, "jauna-sezona");
    assert.equal(article.authorStaffId, data.staff.coach);
    const [cover] = await db.select().from(schema.photos).where(eq(schema.photos.id, article.photoId));
    assert.deepEqual([cover.width, cover.height], [1600, 900]);
    assert.ok(fileExists(cover.url));
  });

  test("a new article without a cover is refused before anything is stored", async () => {
    const mark = await journalMark();
    assert.deepEqual(await saveArticle(null, formData(FIELDS), by), { error: "Attēls ir obligāts." });
    assert.deepEqual(await journalSince(mark), []);
  });

  test("a new cover and an emptied gallery unlink the old photos; their rows and files stay (plan §7, required change 7)", async () => {
    const articleId = data.articles.seasonStart;
    const mark = await journalMark();
    const result = await saveArticle(articleId, formData({
      ...FIELDS, image: pngFile(), galleryList: galleryListText({ ...(await openedList(articleId)), items: [] }),
    }), by);
    assert.ok("ok" in result);
    // No team is ticked in this save, so the dataset article's team link goes too.
    assert.deepEqual(journalSummary(await journalSince(mark)), ["photos create", "articles update", "article_teams delete", "article_photos delete"]);
    assert.equal(await photoUrl(data.photos.cover), "/uploads/news/sezonas-sakums.jpg");
    assert.ok(fileExists("/uploads/news/sezonas-sakums.jpg"), "the replaced cover's file stays");
    assert.ok(fileExists("/uploads/players/paraugs-a.png"), "the unlinked gallery photo's file stays");
    assert.equal(await db.$count(schema.articlePhotos, eq(schema.articlePhotos.articleId, articleId)), 0);
  });

  test("an unchanged save writes nothing to the journal", async () => {
    const [article] = await db.select().from(schema.articles).where(eq(schema.articles.id, data.articles.seasonStart));
    await db.insert(schema.articleTeams).values({ articleId: article.id, teamId: data.teams.footballU15 });
    const mark = await journalMark();
    const result = await saveArticle(article.id, formData(withFields(FIELDS, {
      title: article.title, excerpt: article.excerpt, date: article.date, category: article.category, body: article.body,
      authorStaffId: article.authorStaffId === null ? "" : String(article.authorStaffId),
      teamIds: [String(data.teams.footballU15)], galleryList: galleryListText(await openedList(article.id)),
    })), by);
    assert.ok("ok" in result);
    assert.deepEqual(await journalSince(mark), []);
  });

  test("several teams of two sports: each link journaled; unticking one removes only it; none makes the article club-wide", async () => {
    const teamsOf = async (id: number) => (await db.select().from(schema.articleTeams).where(eq(schema.articleTeams.articleId, id))).map((row) => row.teamId).sort();
    const both = [data.teams.footballU15, data.teams.futsalU15];
    const created = await saveArticle(null, formData({ ...FIELDS, title: "Divas komandas", teamIds: both.map(String), image: pngFile() }), by);
    assert.ok("ok" in created);
    assert.deepEqual(await teamsOf(created.ok.id), [...both].sort());

    const resave = (teamIds: number[]) => saveArticle(created.ok.id, formData({ ...FIELDS, title: "Divas komandas", teamIds: teamIds.map(String) }), by);
    let mark = await journalMark();
    assert.ok("ok" in await resave([data.teams.futsalU15]));
    assert.deepEqual(journalSummary(await journalSince(mark)), ["article_teams delete"]);
    assert.deepEqual(await teamsOf(created.ok.id), [data.teams.futsalU15]);

    mark = await journalMark();
    assert.deepEqual(await resave([data.teams.futsalU15, 999]), { error: "Kāda no izvēlētajām komandām vairs nav atrodama." });
    assert.deepEqual(await journalSince(mark), []);

    assert.ok("ok" in await resave([data.teams.footballU15, data.teams.futsalU15]));
    mark = await journalMark();
    assert.deepEqual(await deleteArticle(created.ok.id, by), { ok: null });
    assert.deepEqual(journalSummary(await journalSince(mark)), ["article_teams delete", "article_teams delete", "articles delete"]);
    assert.deepEqual(await teamsOf(created.ok.id), []);
  });

  test("a refused gallery file: nothing is saved and this request's stored files are removed; old files stay", async () => {
    const before = filesIn("articles");
    const mark = await journalMark();
    const result = await saveArticle(null, formData({ ...FIELDS, image: pngFile(), galleryFiles: [pngFile(), brokenImageFile()],
      galleryList: galleryListText({ base: [], items: [{ new: 0, caption: "" }, { new: 1, caption: "" }] }) }), by);
    assert.deepEqual(result, { error: "Neizdevās nolasīt attēla izmērus." });
    assert.deepEqual(filesIn("articles"), before);
    assert.deepEqual(await journalSince(mark), []);
  });

  test("a failed write (author deleted meanwhile) rolls back and removes the new file", async () => {
    const before = filesIn("articles");
    const mark = await journalMark();
    const result = await saveArticle(null, formData({ ...FIELDS, authorStaffId: "999", image: pngFile() }), by);
    assert.deepEqual(result, { error: "Izvēlētais autors vairs nav atrodams." });
    assert.deepEqual(filesIn("articles"), before);
    assert.deepEqual(await journalSince(mark), []);
  });
});

describe("saveArticle: the gallery is one ordered list", () => {
  const photoRow = async (url: string) => (await db.insert(schema.photos).values({ url, createdAt: 1 }).returning())[0].id;

  /** A fresh article whose gallery is three saved photos A, B, C with alts and the first with a caption. */
  async function articleWithGallery(title: string) {
    // The form's title, so a save of only the gallery changes only the gallery; `title` names the photos.
    const created = await saveArticle(null, formData({ ...FIELDS, image: pngFile() }), by);
    assert.ok("ok" in created);
    const id = created.ok.id;
    for (const [position, name] of ["a", "b", "c"].entries()) {
      await db.insert(schema.articlePhotos).values({
        articleId: id, photoId: await photoRow(`/uploads/articles/${title}-${name}.jpg`), position,
        alt: `Alt ${name}`, caption: position === 0 ? "Pirmais" : null, createdAt: 1,
      });
    }
    const rows = await galleryRows(id);
    return { id, rows, opened: await openedList(id) };
  }

  const save = (id: number, list: GalleryListValue, files: File[] = [], more: Record<string, string> = {}) =>
    saveArticle(id, formData({ ...FIELDS, ...more, galleryList: galleryListText(list), ...(files.length > 0 ? { galleryFiles: files } : {}) }), by);
  const shown = async (id: number) => (await loadArticleGallery(id)).map(({ src, alt, caption }) => `${src.split("-").pop()}|${alt}|${caption}`);

  test("a new photo with a caption is added after the saved ones, which keep their alt and caption", async () => {
    const { id, opened } = await articleWithGallery("pievienot");
    const mark = await journalMark();
    assert.ok("ok" in await save(id, { ...opened, items: [...opened.items, { new: 0, caption: "Jauns" }] }, [pngFile()]));
    assert.deepEqual(journalSummary(await journalSince(mark)), ["photos create", "article_photos create"]);
    const gallery = await loadArticleGallery(id);
    assert.deepEqual((await shown(id)).slice(0, 3), ["a.jpg|Alt a|Pirmais", "b.jpg|Alt b|", "c.jpg|Alt c|"]);
    assert.deepEqual([gallery[3].alt, gallery[3].caption], ["", "Jauns"]);
  });

  test("removing one unlinks only it: the photo row stays", async () => {
    const { id, rows, opened } = await articleWithGallery("nonemt");
    const mark = await journalMark();
    assert.ok("ok" in await save(id, { ...opened, items: opened.items.filter((_, index) => index !== 1) }));
    assert.deepEqual(journalSummary(await journalSince(mark)), ["article_photos update", "article_photos delete"]);
    assert.deepEqual(await shown(id), ["a.jpg|Alt a|Pirmais", "c.jpg|Alt c|"]);
    assert.equal(await db.$count(schema.photos, eq(schema.photos.id, rows[1].photoId)), 1);
  });

  test("reordering keeps each row with its alt and caption", async () => {
    const { id, rows, opened } = await articleWithGallery("seciba");
    assert.ok("ok" in await save(id, { ...opened, items: [opened.items[2], opened.items[0], opened.items[1]] }));
    assert.deepEqual(await shown(id), ["c.jpg|Alt c|", "a.jpg|Alt a|Pirmais", "b.jpg|Alt b|"]);
    assert.deepEqual((await galleryRows(id)).map((row) => row.id), [rows[2].id, rows[0].id, rows[1].id], "the same rows, not new ones");
  });

  test("a new photo is put between saved ones", async () => {
    const { id, opened } = await articleWithGallery("starp");
    assert.ok("ok" in await save(id, { ...opened, items: [opened.items[0], { new: 0, caption: "" }, opened.items[1], opened.items[2]] }, [pngFile()]));
    const gallery = await shown(id);
    assert.equal(gallery.length, 4);
    assert.deepEqual([gallery[0], gallery[2], gallery[3]], ["a.jpg|Alt a|Pirmais", "b.jpg|Alt b|", "c.jpg|Alt c|"]);
  });

  test("a caption is saved; an emptied one is none and the page shows nothing", async () => {
    const { id, opened } = await articleWithGallery("apraksts");
    assert.ok("ok" in await save(id, { ...opened, items: [{ ...opened.items[0], caption: "  " }, { ...opened.items[1], caption: "Otrais" }, opened.items[2]] }));
    assert.deepEqual((await galleryRows(id)).map((row) => row.caption), [null, "Otrais", null]);
    assert.deepEqual(await shown(id), ["a.jpg|Alt a|", "b.jpg|Alt b|Otrais", "c.jpg|Alt c|"]);
  });

  test("one photo twice in the gallery: each row keeps its own alt and caption through a reorder", async () => {
    const { id } = await articleWithGallery("divreiz");
    const photoId = await photoRow("/uploads/articles/divreiz-x.jpg");
    await db.delete(schema.articlePhotos).where(eq(schema.articlePhotos.articleId, id));
    await db.insert(schema.articlePhotos).values([
      { articleId: id, photoId, position: 0, alt: "Pirmā", caption: "Viens", createdAt: 1 },
      { articleId: id, photoId, position: 1, alt: "Otrā", caption: "Divi", createdAt: 1 },
    ]);
    const opened = await openedList(id);
    assert.ok("ok" in await save(id, { ...opened, items: [opened.items[1], { ...opened.items[0], caption: "Viens!" }] }));
    assert.deepEqual(await shown(id), ["x.jpg|Otrā|Divi", "x.jpg|Pirmā|Viens!"]);
  });

  test("a gallery row of another article is refused; nothing is written", async () => {
    const own = await articleWithGallery("sava");
    const other = await articleWithGallery("cita");
    const mark = await journalMark();
    const result = await save(own.id, { ...own.opened, items: [...own.opened.items, other.opened.items[0]] });
    assert.ok("error" in result);
    assert.deepEqual(await journalSince(mark), []);
    assert.equal((await galleryRows(other.id)).length, 3);
  });

  test("two tabs: the second tab's save is refused and the first tab's gallery is not lost, even for a title-only edit", async () => {
    const { id, opened } = await articleWithGallery("cilnes");
    assert.ok("ok" in await save(id, { ...opened, items: [...opened.items, { new: 0, caption: "No pirmās cilnes" }] }, [pngFile()]));
    const before = filesIn("articles");
    const mark = await journalMark();
    assert.deepEqual(await save(id, opened, [], { title: "Cits virsraksts" }), { error: STALE_GALLERY_TEXT });
    assert.deepEqual(await save(id, { ...opened, items: [] }), { error: STALE_GALLERY_TEXT });
    assert.deepEqual(await save(id, { ...opened, items: [...opened.items, { new: 0, caption: "" }] }, [pngFile()]), { error: STALE_GALLERY_TEXT });
    assert.deepEqual(await journalSince(mark), []);
    assert.deepEqual(filesIn("articles"), before, "the refused save's new file is removed");
    assert.equal((await shown(id)).length, 4);
  });

  test("a form without the list (opened before the update) is refused, not read as an empty gallery", async () => {
    const { id } = await articleWithGallery("veca");
    const result = await saveArticle(id, formData(withFields(FIELDS, { galleryList: undefined })), by);
    assert.ok("error" in result);
    assert.equal((await galleryRows(id)).length, 3);
  });

  test("a new article cannot take another article's gallery rows (as a copy would)", async () => {
    const other = await articleWithGallery("orig");
    const result = await saveArticle(null, formData({
      ...FIELDS, title: "Kopija", image: pngFile(), galleryList: galleryListText({ base: [], items: [other.opened.items[0]] }),
    }), by);
    assert.ok("error" in result);
    assert.equal((await galleryRows(other.id)).length, 3);
  });

  test("«Priekšskatīt» after a reorder, a new caption and a new photo shows what the page shows after the save", async () => {
    const { id, opened } = await articleWithGallery("prieks");
    const list: GalleryListValue = { ...opened, items: [opened.items[2], { new: 0, caption: "Jauns" }, { ...opened.items[0], caption: "Mainīts" }] };
    const preview = await buildArticlePreview(id, formData({ ...FIELDS, galleryList: galleryListText(list) }));
    assert.deepEqual(preview.problems, []);
    const parsed = parseGalleryList(galleryListText(list), null);
    assert.ok(!("error" in parsed));
    const previewed = composeGallery(parsed, preview.savedGallery, ["NEW"]);

    assert.ok("ok" in await save(id, list, [pngFile()]));
    const published = await loadArticleGallery(id);
    assert.equal(previewed[1].src, "NEW");
    assert.deepEqual(previewed.map((photo, index) => (photo.src === "NEW" ? { ...photo, src: published[index].src } : photo)), published);
  });
});

describe("deleteArticle", () => {
  test("deleting an article whose gallery shares a photo with a player: rows journaled, the photo and its file stay", async () => {
    // A fresh article with the dataset's shared photo in its gallery, as the dataset article had.
    const created = await saveArticle(null, formData({ ...FIELDS, title: "Kopīgs foto", image: pngFile() }), by);
    assert.ok("ok" in created);
    await db.insert(schema.articlePhotos).values({ articleId: created.ok.id, photoId: data.photos.shared, position: 0, createdAt: 1 });

    const mark = await journalMark();
    assert.deepEqual(await deleteArticle(created.ok.id, by), { ok: null });
    const journal = await journalSince(mark);
    assert.deepEqual(journalSummary(journal), ["article_photos delete", "articles delete"]);
    assert.ok(journal.every((row) => row.actor === "admin" && row.after === null));

    assert.equal(await photoUrl(data.photos.shared), "/uploads/players/paraugs-a.png");
    assert.ok(fileExists("/uploads/players/paraugs-a.png"));
    const [player] = await db.select().from(schema.players).where(eq(schema.players.id, data.players.namesakeOlder));
    assert.equal(player.photoId, data.photos.shared, "the player still shows the shared photo");
  });

  test("an article already deleted elsewhere is nothing to do", async () => {
    const mark = await journalMark();
    assert.deepEqual(await deleteArticle(9999, by), { ok: null });
    assert.deepEqual(await journalSince(mark), []);
  });
});
