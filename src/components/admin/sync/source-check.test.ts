import assert from "node:assert/strict";
import { test } from "node:test";

import { load } from "cheerio";
import { AppRouterContext } from "next/dist/shared/lib/app-router-context.shared-runtime";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";

import type { SourcePreview } from "@/lib/sync/preview/source-preview";
import { SourceCheck } from "./source-check";

const preview = (over: Partial<SourcePreview["counts"]> = {}, state: "same" | "waiting" = "same", questionKinds: SourcePreview["questionKinds"] = []) => ({
  fingerprint: "x", partial: false, problems: [], warning: null, listed: 1, asks: [], questionKinds,
  rows: [{ key: "1", date: "09.05.2026", time: "10:00", home: "AFA Olaine", away: "FK Paraugs", venue: null, score: null, state, notes: [] }],
  counts: { newGames: 0, changedGames: 0, questions: 0, suggestions: 0, protocols: 0, rosterAdded: 0, rosterChanged: 0, logos: 0, ...over },
}) as unknown as SourcePreview;

function render(value: SourcePreview) {
  const router = {} as React.ContextType<typeof AppRouterContext>;
  const page = createElement(SourceCheck, { sourceId: 1, preview: value, runningSince: null });
  return load(renderToStaticMarkup(createElement(AppRouterContext.Provider, { value: router }, page)));
}

test("when something waits for an answer, the top says where to answer and offers «Saglabāt» there too", () => {
  for (const value of [preview({ questions: 2 }), preview({}, "waiting")]) {
    const $ = render(value);
    assert.match($.root().text(), /Atbildēt varēs pēc „Saglabāt”\./);
    assert.equal($("button").filter((_, button) => $(button).text() === "Saglabāt").length, 2);
  }
});

test("new questions are counted by kind at the top", () => {
  const $ = render(preview({ questions: 3 }, "waiting", ["unknown_opponent", "unknown_venue", "unknown_venue"]));
  assert.match($.root().text(), /Pēc „Saglabāt” būs jāatbild: 1 pretinieks · 2 vietas\./);
});

test("with nothing to answer there is one «Saglabāt», below the table", () => {
  const $ = render(preview());
  assert.doesNotMatch($.root().text(), /Atbildēt varēs/);
  assert.equal($("button").filter((_, button) => $(button).text() === "Saglabāt").length, 1);
});

test("the top says in one line what a save writes, zeros left out", () => {
  assert.match(render(preview({ logos: 7, protocols: 6 })).root().text(), /Saglabājot tiks ierakstīts — pretinieku logo: 7\. Vēl jānolasa protokoli: 6\./);
  assert.match(render(preview()).root().text(), /Nekas jauns nav atrasts\./);
});

test("a game of another year than the season's is said in a line of its own", () => {
  const warning = "Brīdinājums: gads neatbilst sezonai „2027”, spēles: 1 (09.05.2026.)";
  assert.equal(render({ ...preview(), warning })("p.bg-warning-soft").text(), warning);
  assert.equal(render(preview())("p.bg-warning-soft").length, 0);
});
