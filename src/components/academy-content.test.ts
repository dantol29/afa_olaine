import assert from "node:assert/strict";
import { test } from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { load } from "cheerio";

import { AcademyContent } from "./academy-content";

const teams = [
  { id: 1, name: "U10", groupPhotoUrl: null, players: [], coaches: [
    { id: 11, name: "Anna Ozola", position: "Trenere", photoUrl: "/uploads/coaches/anna.jpg" },
    { id: 12, name: "Jānis Kalniņš", position: "Trenera palīgs", photoUrl: null },
  ] },
  { id: 2, name: "U12", groupPhotoUrl: null, players: [], coaches: [
    { id: 13, name: "Pēteris Bērziņš", position: "Treneris", photoUrl: null },
  ] },
  { id: 3, name: "U14", groupPhotoUrl: null, players: [], coaches: [] },
];

test("academy shows coaches and their profiles under their assigned teams", () => {
  const $ = load(renderToStaticMarkup(createElement(AcademyContent, { teams, initialTeam: null })));
  const team = $("#team-1");
  assert.equal(team.find('a[href="/komanda/treneri/11"]').text().includes("Anna Ozola"), true);
  assert.equal(team.find('a[href="/komanda/treneri/12"]').text().includes("Trenera palīgs"), true);
  assert.equal(team.find('img[alt="Anna Ozola"]').length, 1);
  assert.equal(team.find('a[href="/komanda/treneri/13"]').length, 0);
  assert.equal($("#team-2").find('a[href="/komanda/treneri/13"]').length, 1);
  assert.equal($("#team-3 h3").filter((_, node) => $(node).text() === "Treneri").length, 0);
});

test("academy team filter also filters coaches", () => {
  const $ = load(renderToStaticMarkup(createElement(AcademyContent, { teams, initialTeam: "2" })));
  assert.equal($('a[href="/komanda/treneri/13"]').length, 1);
  assert.equal($('a[href="/komanda/treneri/11"]').length, 0);
  assert.equal($("#team-1").length, 0);
});
