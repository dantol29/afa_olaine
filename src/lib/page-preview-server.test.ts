// «Priekšskatīt» of a saved article or event, sent as the form holds it, draws what the public page draws.
import assert from "node:assert/strict";
import { before, test } from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";

import { applySchema, db, insertEvent, insertTeam, insertVenue } from "../../test/db";
import { ArticlePageContent } from "@/components/article-page-content";
import { ArticleView } from "@/components/article-view";
import { EventPageContent } from "@/components/event-page-content";
import { EventView } from "@/components/event-view";
import * as schema from "@/db/schema";

import { buildArticlePreview } from "./article-preview-server";
import { buildEventPreview } from "./event-preview-server";
import { galleryListText, STALE_GALLERY_TEXT } from "./gallery-list";
import { loadEventPage } from "./event-page-server";
import { loadArticleByAddress } from "./jaunumi-server";

const createdAt = Date.UTC(2026, 0, 1);
let authorId: number;
let articleId: number;
let eventId: number;
let teamId: number;
let galleryRowId: number;

const photo = async (url: string) => (await db.insert(schema.photos).values({ url, createdAt }).returning())[0].id;
const form = (values: Record<string, string>) => {
  const data = new FormData();
  for (const [name, value] of Object.entries(values)) data.append(name, value);
  return data;
};

before(async () => {
  await applySchema();
  teamId = (await insertTeam({ name: "U11" })).id;
  [{ id: authorId }] = await db.insert(schema.staff).values({ name: "Izdomāts Autors", status: "active", isVisible: true, createdAt }).returning();
  [{ id: articleId }] = await db.insert(schema.articles).values({
    slug: "raksts", title: "Raksts", excerpt: "Ievads", date: "2026-10-01", category: "Klubs", body: "<p>Teksts</p>",
    photoId: await photo("/uploads/articles/cover.jpg"), authorStaffId: authorId, createdAt,
  }).returning();
  [{ id: galleryRowId }] = await db.insert(schema.articlePhotos)
    .values({ articleId, photoId: await photo("/uploads/articles/g.jpg"), position: 0, alt: "Apraksts", caption: "Paraksts", createdAt }).returning();
  const venue = await insertVenue({ name: "Izdomātā halle", address: "Parauga iela 1" });
  await db.insert(schema.venueAliases).values({ ownerId: venue.id, kind: "name", value: "Halle", createdAt });
  eventId = (await insertEvent({ venueId: venue.id, title: "Sapulce", description: "<p>Apraksts</p>", photoId: await photo("/uploads/events/e.jpg") }, [teamId])).id;
});

const savedArticleGallery = () => galleryListText({ base: [galleryRowId], items: [{ row: galleryRowId, caption: "Paraksts" }] });
const articleFields = (more: Record<string, string> = {}) => ({
  title: "Raksts", excerpt: "Ievads", date: "2026-10-01", category: "Klubs", body: "<p>Teksts</p>", authorStaffId: String(authorId),
  galleryList: savedArticleGallery(), ...more,
});

test("an article unchanged in the form looks as its public page, with the saved gallery's captions", async () => {
  const found = await loadArticleByAddress(`raksts-${articleId}`);
  const preview = await buildArticlePreview(articleId, form(articleFields()));
  assert.deepEqual(preview.problems, []);
  assert.equal(preview.shareAddress, `/jaunumi/raksts-${articleId}`);
  assert.equal(
    renderToStaticMarkup(createElement(ArticleView, { article: preview.article, bodyHtml: preview.bodyHtml })),
    renderToStaticMarkup(createElement(ArticlePageContent, { article: found!.article })),
  );
});

test("a hidden author is signed as on the site, by the club, the text is cleaned, a removed gallery is gone and nothing is written", async () => {
  const [hidden] = await db.insert(schema.staff).values({ name: "Slēpts Autors", status: "active", isVisible: false, createdAt }).returning();
  const preview = await buildArticlePreview(articleId, form(articleFields({
    authorStaffId: String(hidden.id), body: '<p onclick="x()">Jauns</p><script>x</script>',
    galleryList: galleryListText({ base: [galleryRowId], items: [] }),
  })));
  assert.doesNotMatch(JSON.stringify(preview), /Slēpts/);
  assert.match(renderToStaticMarkup(createElement(ArticleView, { article: preview.article, bodyHtml: preview.bodyHtml })), /Autors: <span[^>]*>AFA Olaine<\/span><\/p>/);
  assert.equal(preview.bodyHtml, "<p>Jauns</p>");
  assert.deepEqual(preview.article.gallery, []);
  assert.equal((await loadArticleByAddress(`raksts-${articleId}`))!.article.authorName, "Izdomāts Autors");
});

test("a gallery saved meanwhile in another tab is named as what a save would refuse", async () => {
  const preview = await buildArticlePreview(articleId, form(articleFields({ galleryList: galleryListText({ base: [], items: [] }) })));
  assert.deepEqual(preview.problems, [`Saglabāt vēl nevarēs: ${STALE_GALLERY_TEXT}`]);
});

test("an empty new article is drawn, with what a save would refuse and no address to share", async () => {
  const preview = await buildArticlePreview(null, form({}));
  assert.deepEqual([preview.article.title, preview.article.date, preview.article.image, preview.shareAddress], ["Virsraksts", "", "", null]);
  assert.match(preview.problems[0], /Virsraksts ir obligāts/);
  assert.equal(preview.related.length, 1);
});

const eventFields = (more: Record<string, string> = {}) => ({
  title: "Sapulce", date: "2026-10-14", startTime: "18:00", endTime: "19:00", location: "halle", description: "<p>Apraksts</p>",
  teamIds: String(teamId), galleryList: galleryListText({ base: [], items: [] }), ...more,
});

test("an event unchanged in the form looks as its public page; another spelling of the venue gives its address", async () => {
  const preview = await buildEventPreview(eventId, form(eventFields()));
  assert.deepEqual(preview.problems, []);
  assert.deepEqual([preview.event.location, preview.event.address], ["Izdomātā halle", "Parauga iela 1"]);
  assert.equal(
    renderToStaticMarkup(createElement(EventView, { event: preview.event, descriptionHtml: preview.descriptionHtml })),
    renderToStaticMarkup(createElement(EventPageContent, { event: (await loadEventPage(eventId))! })),
  );
});

test("a new event with a new place: no address, no saved photos, an empty description hidden, no venue added", async () => {
  const venues = (await db.select().from(schema.venues)).length;
  const preview = await buildEventPreview(null, form(eventFields({ location: "Jauna vieta", description: "<p></p>" })));
  assert.deepEqual(
    [preview.event.location, preview.event.address, preview.event.image, preview.descriptionHtml, preview.shareAddress],
    ["Jauna vieta", null, null, null, null],
  );
  assert.equal((await db.select().from(schema.venues)).length, venues);
});
