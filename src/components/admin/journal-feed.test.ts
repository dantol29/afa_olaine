import assert from "node:assert/strict";
import { test } from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { load } from "cheerio";

import { JournalFeed, type JournalFeedEntry } from "@/components/admin/journal-feed";

const entry = (id: number, createdAt: number, name: string, href?: string): JournalFeedEntry => ({
  id, createdAt, href,
  who: { name: "Parauga lietotājs", note: null },
  words: { id, kind: "Spēle", isPart: false, name, context: "Spēle", action: "mainīts", lines: [{ type: "change", label: "Sākums", before: "10:00", after: "12:00" }] },
});

test("each day has one heading with its entries under it: time, who, what and the changes", () => {
  const $ = load(renderToStaticMarkup(createElement(JournalFeed, {
    entries: [
      entry(2, Date.UTC(2026, 4, 12, 9, 30), "Otrā", "/admin/zurnals?tabula=games&ieraksts=2"),
      entry(1, Date.UTC(2026, 4, 11, 6, 5), "Pirmā"),
    ],
  })));
  assert.deepEqual($("h2").map((_, heading) => $(heading).text()).get(), ["Otrdiena, 12.05.2026.", "Pirmdiena, 11.05.2026."]);
  const first = $("section").first();
  assert.equal(first.find("li").length, 1);
  assert.equal(first.find("time").text(), "12:30");
  for (const part of ["Parauga lietotājs", "Otrā", "Spēle · mainīts", "Sākums:", "10:00", "12:00"]) assert.match(first.text(), new RegExp(part));
  assert.equal(first.find("a").attr("href"), "/admin/zurnals?tabula=games&ieraksts=2");
  assert.equal($("section").last().find("a").length, 0);
});

test("without entries the feed says so", () => {
  const $ = load(renderToStaticMarkup(createElement(JournalFeed, { entries: [] })));
  assert.match($.text(), /Izmaiņu nav\. Izmēģiniet citus filtrus\./);
  assert.equal($("h2").length, 0);
});
