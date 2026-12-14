import assert from "node:assert/strict";
import { before, describe, test } from "node:test";

import { eq } from "drizzle-orm";

import * as schema from "@/db/schema";
import { articleTeamNames } from "@/lib/article-teams";
import { newsTeamOptions } from "@/lib/news-filters";
import { loadArticleByAddress, loadArticles, loadRelatedArticles } from "@/lib/jaunumi-server";
import { insertDataset, type Dataset } from "../../test/dataset";
import { applySchema, db } from "../../test/db";

// Articles on schema 1.0.0, on the invented dataset plus a few articles with chosen ids. The translation keeps every
// article's id and slug, so these stand for addresses saved before it.

const at = { createdAt: Date.UTC(2026, 0, 1) };
let data: Dataset;

/** Article ids chosen apart from the dataset's, as a real database has them. */
const DEBUT_ID = 5;
const SCORE_ID = 11;
const YEAR_SLUG_ID = 12;
const HIDDEN_AUTHOR_ID = 15;

before(async () => {
  await applySchema();
  data = await insertDataset(db);
  const article = (values: Partial<typeof schema.articles.$inferInsert> & { id: number; slug: string; title: string; date: string }) =>
    db.insert(schema.articles).values({ excerpt: "Īsi.", category: "Klubs", photoId: data.photos.cover, body: "<p>Teksts.</p>", ...at, ...values });
  await article({ id: DEBUT_ID, slug: "jauna-sezona-telpas", title: "Jauna sezona telpās", date: "2025-03-05" });
  // A slug that itself ends in numbers, as a score does: "…-3-1" followed by the id.
  await article({ id: SCORE_ID, slug: "uzvara-kausa-3-1", title: "Uzvara kausā — 3:1", date: "2025-09-21" });
  // An old address (the slug alone) that ends in another article's id.
  await article({ id: YEAR_SLUG_ID, slug: `sezona-${DEBUT_ID}`, title: "Sezona", date: "2025-01-10" });
  const [hidden] = await db.insert(schema.staff).values({ name: "Slēptais Autors", status: "active", isVisible: false, ...at }).returning();
  await article({ id: HIDDEN_AUTHOR_ID, slug: "bez-saites", title: "Bez saites", date: "2024-11-02", authorStaffId: hidden.id });
});

describe("old article addresses (acceptance criterion 8)", () => {
  test("an address saved before the translation, <slug>-<id>, opens the same article as its current address", async () => {
    for (const [id, slug, title] of [
      [DEBUT_ID, "jauna-sezona-telpas", "Jauna sezona telpās"],
      [SCORE_ID, "uzvara-kausa-3-1", "Uzvara kausā — 3:1"],
    ] as const) {
      const found = await loadArticleByAddress(`${slug}-${id}`);
      assert.ok(found, `${slug}-${id}`);
      assert.deepEqual([found.article.id, found.article.slug, found.article.title], [id, slug, title]);
      assert.equal(found.isCurrentAddress, true);
      assert.equal(found.article.path, `/jaunumi/${slug}-${id}`);
    }
  });

  test("an address with the slug alone still opens the article and moves to the current address", async () => {
    const found = await loadArticleByAddress("uzvara-kausa-3-1");
    assert.equal(found?.article.id, SCORE_ID);
    assert.equal(found?.isCurrentAddress, false);
  });

  test("a slug-alone address ending in another article's id opens the article with that slug", async () => {
    const found = await loadArticleByAddress(`sezona-${DEBUT_ID}`);
    assert.equal(found?.article.id, YEAR_SLUG_ID);
    assert.equal(found?.isCurrentAddress, false);
  });

  test("after a rename the old <slug>-<id> keeps opening the article, which moves to its new address", async () => {
    await db.update(schema.articles).set({ slug: "sezona-telpas" }).where(eq(schema.articles.id, DEBUT_ID));
    try {
      const found = await loadArticleByAddress(`jauna-sezona-telpas-${DEBUT_ID}`);
      assert.equal(found?.article.id, DEBUT_ID);
      assert.equal(found?.isCurrentAddress, false);
      assert.equal(found?.article.path, `/jaunumi/sezona-telpas-${DEBUT_ID}`);
    } finally {
      await db.update(schema.articles).set({ slug: "jauna-sezona-telpas" }).where(eq(schema.articles.id, DEBUT_ID));
    }
  });

  test("an unknown address opens nothing", async () => {
    assert.equal(await loadArticleByAddress("nav-tada-999"), null);
    assert.equal(await loadArticleByAddress("nav-tada"), null);
  });
});

describe("an article's page", () => {
  test("reads the cover and the gallery from photos, with alt, caption and saved order", async () => {
    const [second] = await db.insert(schema.photos).values({ url: "/uploads/news/otra.jpg", ...at }).returning();
    // Added first but placed after the dataset's photo (position 0).
    await db.insert(schema.articlePhotos).values({ articleId: data.articles.seasonStart, photoId: second.id, position: 1, caption: "Otrais puslaiks", ...at });
    const found = await loadArticleByAddress(`sezonas-sakums-${data.articles.seasonStart}`);
    assert.equal(found?.article.image, "/uploads/news/sezonas-sakums.jpg");
    assert.deepEqual(found?.article.gallery, [
      { src: "/uploads/players/paraugs-a.png", alt: "Pēteris Paraugs", caption: "" },
      { src: "/uploads/news/otra.jpg", alt: "", caption: "Otrais puslaiks" },
    ]);
  });

  test("signs with the author's main role and links a visible author's profile", async () => {
    const found = await loadArticleByAddress(`sezonas-sakums-${data.articles.seasonStart}`);
    assert.equal(found?.article.authorName, "Andris Trenerītis");
    assert.equal(found?.article.authorPosition, "Galvenais treneris");
    assert.equal(found?.article.authorPath, `/vadiba/${data.staff.coach}`);
  });

  test("a hidden author without positions: the name only, no role line and no link", async () => {
    const found = await loadArticleByAddress(`bez-saites-${HIDDEN_AUTHOR_ID}`);
    assert.equal(found?.article.authorName, "Slēptais Autors");
    assert.equal(found?.article.authorPosition, undefined);
    assert.equal(found?.article.authorPath, undefined);
  });

  test("an article without an author or team is the club's", async () => {
    const found = await loadArticleByAddress(`jauna-sezona-telpas-${DEBUT_ID}`);
    assert.equal(found?.article.authorName, undefined);
    assert.deepEqual(found?.article.teams, []);
  });
});

describe("article lists", () => {
  test("newest first, with each team's sport for the grouped team filter; a limit counts articles, not teams", async () => {
    const all = await loadArticles();
    assert.deepEqual(all.map((article) => article.id), [data.articles.seasonStart, SCORE_ID, DEBUT_ID, YEAR_SLUG_ID, HIDDEN_AUTHOR_ID]);
    const teamsOf = (article: (typeof all)[number]) => article.teams.map(({ id, name, sport }) => [id, name, sport]);
    assert.deepEqual(teamsOf(all[0]), [[data.teams.footballU15, "U15", "Futbols"]]);
    await db.insert(schema.articleTeams).values({ articleId: data.articles.seasonStart, teamId: data.teams.futsalU15 });
    try {
      assert.deepEqual(teamsOf((await loadArticles(2))[0]), [[data.teams.footballU15, "U15", "Futbols"], [data.teams.futsalU15, "U15", "Futzāls"]]);
      assert.equal(articleTeamNames((await loadArticles(1))[0].teams), "U15 (Futbols), U15 (Futzāls)");
      assert.equal((await loadArticles(2)).length, 2);
    } finally {
      await db.delete(schema.articleTeams).where(eq(schema.articleTeams.teamId, data.teams.futsalU15));
    }
    assert.deepEqual((await loadArticles(2)).map((article) => article.id), [data.articles.seasonStart, SCORE_ID]);
  });

  test("a team's activity comes with the article, so the news filter can leave an inactive one out", async () => {
    await db.update(schema.teams).set({ isActive: false }).where(eq(schema.teams.id, data.teams.footballU15));
    try {
      const all = await loadArticles();
      assert.deepEqual(all[0].teams.map(({ id, isActive }) => [id, isActive]), [[data.teams.footballU15, false]]);
      assert.deepEqual(newsTeamOptions(all).some((option) => option.id === data.teams.footballU15), false);
    } finally {
      await db.update(schema.teams).set({ isActive: true }).where(eq(schema.teams.id, data.teams.footballU15));
    }
  });

  test("related articles leave out the open one", async () => {
    const related = await loadRelatedArticles("sezonas-sakums", 2);
    assert.deepEqual(related.map((article) => article.path), [`/jaunumi/uzvara-kausa-3-1-${SCORE_ID}`, `/jaunumi/jauna-sezona-telpas-${DEBUT_ID}`]);
    assert.equal(related[0].image, "/uploads/news/sezonas-sakums.jpg");
  });
});

describe("dates (required change 14)", () => {
  test("stored as 'YYYY-MM-DD' and shown in Latvian", async () => {
    const [stored] = await db.select({ date: schema.articles.date }).from(schema.articles).where(eq(schema.articles.id, SCORE_ID));
    assert.equal(stored.date, "2025-09-21");
    const found = await loadArticleByAddress(`uzvara-kausa-3-1-${SCORE_ID}`);
    assert.equal(found?.article.dateKey, "2025-09-21");
    assert.equal(found?.article.date, "21. sept. 2025");
  });
});
