import assert from "node:assert/strict";
import { describe, test } from "node:test";

import { homeChampionshipId } from "@/lib/rules/home-championship";

const sports = [
  { id: 1, key: "football", mainTeamId: 10 },
  { id: 2, key: "futsal", mainTeamId: 20 },
];
const seasons = [{ id: 100, sportId: 1 }, { id: 200, sportId: 2 }];

type ChampionshipInput = Parameters<typeof homeChampionshipId>[0]["championships"][number];
const championship = (id: number, fields: Partial<ChampionshipInput> = {}): ChampionshipInput => ({
  id, seasonId: 100, isCurrent: true, isFriendly: false, sortOrder: null, createdAt: id, ...fields,
});

/** One entry per championship, linked to the given team. */
function dataWith(championships: ChampionshipInput[], teamOf: (id: number) => number = () => 10) {
  const entries = championships.map((item) => ({ id: item.id * 10, championshipId: item.id }));
  const entryTeams = championships.map((item) => ({ entryId: item.id * 10, teamId: teamOf(item.id) }));
  return { sports, seasons, championships, entries, entryTeams };
}

describe("homepage main championship", () => {
  test("first by sort_order; empty sort_order after filled ones", () => {
    const data = dataWith([championship(1), championship(2, { sortOrder: 5 }), championship(3, { sortOrder: 2 })]);
    assert.equal(homeChampionshipId(data), 3);
  });

  test("equal sort_order: created earlier wins", () => {
    const data = dataWith([championship(1, { sortOrder: 1, createdAt: 900 }), championship(2, { sortOrder: 1, createdAt: 100 })]);
    assert.equal(homeChampionshipId(data), 2);
  });

  test("not current, friendly, futsal or without the main team's entry: left out", () => {
    const data = dataWith(
      [
        championship(1, { isCurrent: false, sortOrder: 1 }),
        championship(2, { isFriendly: true, sortOrder: 1 }),
        championship(3, { seasonId: 200, sortOrder: 1 }),
        championship(4, { sortOrder: 1 }),
        championship(5, { sortOrder: 9 }),
      ],
      (id) => (id === 4 ? 11 : 10),
    );
    assert.equal(homeChampionshipId(data), 5);
  });

  test("no main football team or no such championship: none", () => {
    assert.equal(homeChampionshipId({ ...dataWith([championship(1)]), sports: [{ id: 1, key: "football", mainTeamId: null }] }), null);
    assert.equal(homeChampionshipId(dataWith([championship(1, { isFriendly: true })])), null);
  });
});
