import assert from "node:assert/strict";
import { test } from "node:test";

import { pickRosterSeason, rosterSeasonChoices } from "@/lib/admin-roster-seasons";

// Komandas → Sastāvs opens on the sport's current season; a season fresher than the current one is a draft.

const seasons = [
  { id: 1, name: "2025", sortOrder: 2025 },
  { id: 3, name: "2027", sortOrder: 2027 },
  { id: 2, name: "2026", sortOrder: 2026 },
];

test("freshest first; the current season is the default; a fresher one is a draft", () => {
  const choices = rosterSeasonChoices(seasons, 2);
  assert.deepEqual(choices.map((season) => [season.name, season.isCurrent, season.isDraft]), [
    ["2027", false, true], ["2026", true, false], ["2025", false, false],
  ]);
  assert.equal(pickRosterSeason(choices, null)?.id, 2);
  assert.equal(pickRosterSeason(choices, 1)?.id, 1);
  assert.equal(pickRosterSeason(choices, 99)?.id, 2, "a season of another sport is not shown");
});

test("without a current season: no drafts, the freshest season opens; no seasons at all: nothing", () => {
  const choices = rosterSeasonChoices(seasons, null);
  assert.equal(choices.some((season) => season.isDraft || season.isCurrent), false);
  assert.equal(pickRosterSeason(choices, null)?.id, 3);
  assert.equal(pickRosterSeason(rosterSeasonChoices([], null), null), null);
});
