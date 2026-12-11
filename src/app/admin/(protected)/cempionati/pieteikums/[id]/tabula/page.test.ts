import assert from "node:assert/strict";
import { before, test } from "node:test";

import { load } from "cheerio";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";

import * as schema from "@/db/schema";

import { signInAs } from "../../../../../../../../test/admin-session";
import { insertDataset, type Dataset } from "../../../../../../../../test/dataset";
import { applySchema, db } from "../../../../../../../../test/db";
import { mockFetch, OTRA_LIGA_STANDINGS_URL, readLffFixture } from "../../../../../../../../test/lff";
import EntryStandingsTestPage from "./page";

const AT = Date.UTC(2026, 0, 1);
let data: Dataset;
let sourceId: number;

before(async () => {
  await applySchema();
  await signInAs();
  data = await insertDataset(db);
  const [source] = await db.insert(schema.sources).values({ entryId: data.entries.first, type: "lff", createdAt: AT }).returning();
  sourceId = source.id;
  await db.insert(schema.sourceLinks).values({ sourceId, name: "standings", url: OTRA_LIGA_STANDINGS_URL, createdAt: AT });
});

async function open() {
  const page = await EntryStandingsTestPage({ params: Promise.resolve({ id: String(data.entries.first) }), searchParams: Promise.resolve({ avots: String(sourceId) }) });
  return load(renderToStaticMarkup(createElement("div", null, page)));
}

test("the table read: how many teams, our row marked", async (t) => {
  mockFetch(t, readLffFixture("otra-liga-2026.html"));
  const $ = await open();
  const rows = $("tbody tr");
  assert.match($("[role=status]").text(), new RegExp(`^Atrastas ${rows.length} komandas; mūsu rinda izcelta\\.`));
  assert.equal($("tr[aria-current] td").eq(1).text(), "AFA Olaine");
});

test("without our row: says the homepage will show no table, and shows what was read", async (t) => {
  mockFetch(t, readLffFixture("otra-liga-2026.html").replaceAll(">AFA Olaine<", ">Cits klubs<").replaceAll("afa-olaine-13841", "cits-klubs-1"));
  const $ = await open();
  assert.match($("[role=alert]").text(), /Tabulā nav atrasta mūsu komanda — mājaslapā tabula netiks rādīta\./);
  assert.ok($("tbody tr").length > 0);
  assert.equal($("tr[aria-current]").length, 0);
});

test("a page that cannot be read: the old explanation with the picture", async (t) => {
  mockFetch(t, new Error("network down"));
  const $ = await open();
  assert.match($("[role=alert]").text(), /Neizdevās ielādēt tabulu no šī URL\./);
  assert.equal($("[role=alert] img").length, 1);
  assert.equal($("table").length, 0);
});
