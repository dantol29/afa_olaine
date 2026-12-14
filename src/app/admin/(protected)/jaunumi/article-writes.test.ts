import assert from "node:assert/strict";
import { before, describe, test } from "node:test";

import { eq } from "drizzle-orm";

import * as schema from "@/db/schema";

import { brokenImageFile, fileExists, filesIn, journalMark, journalSince, journalSummary, placeFile, pngFile } from "../../../../../test/admin-content";
import { applySchema, db, TEST_ADMIN_ID, insertTestAdmin } from "../../../../../test/db";
import { type Dataset, insertDataset } from "../../../../../test/dataset";
import { formData, withFields } from "../../../../../test/form";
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
};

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
      image: pngFile(1600, 900), highlights: [pngFile(), pngFile()],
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

  test("a new cover and 'remove gallery' unlink the old photos; their rows and files stay (plan §7, required change 7)", async () => {
    const articleId = data.articles.seasonStart;
    const mark = await journalMark();
    const result = await saveArticle(articleId, formData({
      ...FIELDS, image: pngFile(), removeHighlights: "on",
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
      teamIds: [String(data.teams.footballU15)],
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
    const result = await saveArticle(null, formData({ ...FIELDS, image: pngFile(), highlights: [pngFile(), brokenImageFile()] }), by);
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
