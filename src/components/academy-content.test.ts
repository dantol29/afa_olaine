import assert from "node:assert/strict";
import { test } from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { load } from "cheerio";

import { AcademyContent } from "./academy-content";

const teams = [
  { id: 1, name: "U10", groupPhotoUrl: null, players: [], staff: [
    { id: 11, name: "Anna Ozola", role: "Trenere", photoUrl: "/uploads/coaches/anna.jpg" },
    { id: 12, name: "Jānis Kalniņš", role: "Trenera palīgs", photoUrl: null },
  ] },
  { id: 2, name: "U12", groupPhotoUrl: null, players: [{ id: 21, name: "Pēteris Paraugs", number: null, position: null }], staff: [
    { id: 13, name: "Pēteris Bērziņš", role: "Treneris", photoUrl: null },
  ] },
  { id: 3, name: "U14", groupPhotoUrl: null, players: [], staff: [] },
];

const render = (initialTeam: string | null) => load(renderToStaticMarkup(createElement(AcademyContent, { teams, initialTeam })));

test("academy shows staff with their role in the team and links to the new profile addresses", () => {
  const $ = render(null);
  const team = $('[data-team-id="1"]');
  assert.equal(team.find('a[href="/vadiba/11"]').text().includes("Anna Ozola"), true);
  assert.equal(team.find('a[href="/vadiba/12"]').text().includes("Trenera palīgs"), true);
  assert.equal(team.find('img[alt="Anna Ozola"]').length, 1);
  assert.equal(team.find('a[href="/vadiba/13"]').length, 0);
  assert.equal($('[data-team-id="2"]').find('a[href="/vadiba/13"]').length, 1);
  assert.equal($('[data-team-id="2"]').find('a[href="/speletaji/21"]').length, 1);
  assert.equal($('[data-team-id="3"] h3').filter((_, node) => $(node).text() === "Treneri").length, 0);
});

test("a team block has no #team- anchor: a team is reached by ?komanda=", () => {
  const $ = render(null);
  assert.equal($('[id^="team-"]').length, 0);
  assert.equal($('a[href^="/komanda/"]').length, 0);
});

test("?komanda= of a listed team selects it; its staff only", () => {
  const $ = render("2");
  assert.equal($('a[href="/vadiba/13"]').length, 1);
  assert.equal($('a[href="/vadiba/11"]').length, 0);
  assert.equal($('[data-team-id="1"]').length, 0);
  assert.equal($('button[aria-pressed="true"]').text(), "U12");
});

test("?komanda= of a team not on the page (inactive or unknown) opens the default choice, all teams", () => {
  for (const value of ["99", "abc", ""]) {
    const $ = render(value);
    assert.equal($("[data-team-id]").length, 3, value);
    assert.equal($('button[aria-pressed="true"]').text(), "Visas komandas", value);
  }
});
