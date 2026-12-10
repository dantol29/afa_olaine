import assert from "node:assert/strict";
import { test } from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { load } from "cheerio";

import type { ArticlePage } from "@/lib/jaunumi";
import { ArticlePageContent } from "./article-page-content";

const article: ArticlePage = {
  id: 1,
  slug: "komandas-jaunumi",
  path: "/jaunumi/komandas-jaunumi-1",
  title: "Komandas jaunumi",
  excerpt: "Spēles apskats",
  date: "23. nov. 2026",
  dateKey: "2026-11-23",
  category: "Klubs",
  teams: [],
  image: "/hero-team.png",
  body: "<p>Raksta teksts</p>",
  gallery: [],
};

test("article displays all saved gallery photos below its body, with alt and caption", () => {
  const $ = load(renderToStaticMarkup(createElement(ArticlePageContent, {
    article: { ...article, gallery: [
      { src: "/uploads/articles/first.jpg", alt: "Komanda pēc spēles", caption: "Uzvara mājās" },
      { src: "/uploads/articles/second.jpg", alt: "", caption: "" },
    ] },
  })));
  const gallery = $('section[aria-label="Komandas jaunumi — fotoattēli"]');
  assert.equal(gallery.children("h2").text(), "Foto galerija");
  assert.deepEqual(gallery.find("button img").map((_, image) => {
    const url = new URL($(image).attr("src")!, "http://localhost");
    return url.searchParams.get("url") ?? url.pathname;
  }).get(), [
    "/uploads/articles/first.jpg", "/uploads/articles/second.jpg",
  ]);
  assert.equal(gallery.find('button[aria-haspopup="dialog"]').length, 2);
  assert.equal(gallery.find("button img").first().attr("alt"), "Komanda pēc spēles");
  assert.deepEqual(gallery.find("figcaption").map((_, caption) => $(caption).text()).get(), ["Uzvara mājās"]);
  assert.ok($(".article-body").parent().nextAll().find(gallery).length > 0);
});

test("article without gallery photos does not display an empty gallery", () => {
  const $ = load(renderToStaticMarkup(createElement(ArticlePageContent, { article })));
  assert.equal($('section[aria-label="Komandas jaunumi — fotoattēli"]').length, 0);
  assert.equal($(".article-body").text(), "Raksta teksts");
});

test("a visible author's name links to the profile; a hidden author's name is shown without a link", () => {
  const signed = { ...article, authorName: "Andris Trenerītis", authorPosition: "Galvenais treneris" };
  const linked = load(renderToStaticMarkup(createElement(ArticlePageContent, { article: { ...signed, authorPath: "/vadiba/3" } })));
  assert.equal(linked('a[href="/vadiba/3"]').text(), "Andris Trenerītis");
  assert.match(linked("p:contains('Autors:')").text(), /Andris Trenerītis — Galvenais treneris/);
  const hidden = load(renderToStaticMarkup(createElement(ArticlePageContent, { article: signed })));
  assert.equal(hidden("a:contains('Andris Trenerītis')").length, 0);
  assert.match(hidden("p:contains('Autors:')").text(), /Andris Trenerītis — Galvenais treneris/);
});
