import assert from "node:assert/strict";
import { test } from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { load } from "cheerio";

import { buildRosterPlan, initialAnswers, previewLines } from "@/lib/preview/roster-plan";

import { PreviewRows } from "./roster-preview";

// A checked list: rows that ask something are open, the sure ones wait folded under one line. Made-up people.

const player = (id: number, name: string, birthdate: string) => ({ id, name, birthdate, adminNote: null, status: "active" as const, nameVariants: [] });
const plan = buildRosterPlan(
  { kind: "entry", entryId: 1 },
  previewLines("Parauga Spēlētājs 05.03.2010\nJauns Spēlētājs 01.02.2011"),
  { players: [player(9, "Parauga Spēlētājs", "2010-03-05")], rosterRows: [] },
  { kind: "paste" },
);
const props = { plan, answers: initialAnswers(plan), staleKeys: new Set<string>(), reopened: new Set<string>(), onAnswer: () => {} };

test("the sure row is inside a closed «Atrasti» block, the other row outside it", () => {
  const $ = load(renderToStaticMarkup(createElement(PreviewRows, props)));
  assert.equal($("details").length, 1);
  assert.equal($("details").attr("open"), undefined);
  assert.equal($("details summary").text(), "Atrasti pēc vārda un datuma: 1");
  assert.ok($("details").text().includes("Parauga Spēlētājs"));
  assert.ok(!$("details").text().includes("Jauns Spēlētājs"));
  assert.ok($.text().includes("Jauns Spēlētājs"));
});

test("no sure rows — no block", () => {
  const $ = load(renderToStaticMarkup(createElement(PreviewRows, { ...props, reopened: new Set([plan.rows[0].key]) })));
  assert.equal($("details").length, 0);
});
