import assert from "node:assert/strict";
import { describe, test } from "node:test";

import { homeChampionshipAfter, homeChampionshipId, keptHomeChampionshipId } from "@/lib/rules/home-championship";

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

  test("current championships of two football seasons are compared by the same number", () => {
    const data = dataWith([championship(1, { sortOrder: 2 }), championship(2, { seasonId: 101, sortOrder: 1 })]);
    assert.equal(homeChampionshipId({ ...data, seasons: [...seasons, { id: 101, sportId: 1 }] }), 2);
  });

  test("no main football team or no such championship: none", () => {
    assert.equal(homeChampionshipId({ ...dataWith([championship(1)]), sports: [{ id: 1, key: "football", mainTeamId: null }] }), null);
    assert.equal(homeChampionshipId(dataWith([championship(1, { isFriendly: true })])), null);
  });
});

// A write keeps the main one while it may still be it; only when it may not is the next one taken by the rule. The
// confirmation windows name the next one with the same function.
describe("the main championship after a change", () => {
  // 1 was the main one (sort_order 1), stopped being current, and 2 took over by the rule.
  const formerMain = () => dataWith([championship(1, { sortOrder: 1, isCurrent: false }), championship(2), championship(3)]);

  test("a former main one able to be it again does not take the place back", () => {
    const data = formerMain();
    assert.equal(homeChampionshipId(data), 2);
    assert.equal(homeChampionshipAfter(data, { kind: "championship", championshipId: 1, isCurrent: true }), 2);
    const after = { ...data, championships: data.championships.map((row) => (row.id === 1 ? { ...row, isCurrent: true } : row)) };
    assert.equal(homeChampionshipId(after), 1, "the bare rule would bring it back");
    assert.equal(keptHomeChampionshipId(2, after), 2);
  });

  test("the main one no longer current or friendly: the next one by the rule", () => {
    const data = dataWith([championship(1, { sortOrder: 1 }), championship(2), championship(3, { createdAt: 0 })]);
    assert.equal(homeChampionshipAfter(data, { kind: "championship", championshipId: 1, isCurrent: false }), 3);
    assert.equal(homeChampionshipAfter(data, { kind: "championship", championshipId: 1, isFriendly: true }), 3);
    assert.equal(homeChampionshipAfter(data, { kind: "championship", championshipId: 2, isFriendly: true }), 1, "another one: nothing changes");
  });

  test("the main team taken off the main one's only entry, the entry deleted or moved: the next one", () => {
    const data = dataWith([championship(1, { sortOrder: 1 }), championship(2)]);
    assert.equal(homeChampionshipAfter(data, { kind: "entryTeams", entryId: 10, teamIds: [11] }), 2);
    assert.equal(homeChampionshipAfter(data, { kind: "entryRemoved", entryId: 10 }), 2);
    assert.equal(homeChampionshipAfter(data, { kind: "entryMoved", entryId: 10, championshipId: 2 }), 2);
    assert.equal(homeChampionshipAfter(data, { kind: "entryTeams", entryId: 10, teamIds: [10, 11] }), 1);
  });

  test("another entry of the main team keeps the championship the main one", () => {
    const data = dataWith([championship(1, { sortOrder: 1 }), championship(2)]);
    const twoEntries = { ...data, entries: [...data.entries, { id: 11, championshipId: 1 }], entryTeams: [...data.entryTeams, { entryId: 11, teamId: 10 }] };
    assert.equal(homeChampionshipAfter(twoEntries, { kind: "entryRemoved", entryId: 10 }), 1);
  });

  test("another main team: the main one stays if it has that team too, else the first with it; none: no main one", () => {
    const data = dataWith([championship(1, { sortOrder: 1 }), championship(2), championship(3)], (id) => (id === 1 ? 10 : 12));
    assert.equal(homeChampionshipAfter(data, { kind: "mainTeam", sportId: 1, teamId: 12 }), 2);
    assert.equal(homeChampionshipAfter(data, { kind: "mainTeam", sportId: 1, teamId: null }), null);
    assert.equal(homeChampionshipAfter(data, { kind: "mainTeam", sportId: 2, teamId: 12 }), 1, "futsal: nothing changes");
  });
});
