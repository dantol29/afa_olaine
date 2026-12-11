import assert from "node:assert/strict";
import { describe, test } from "node:test";

import { questionEntryId, samePersonGroups, type PersonQuestion } from "@/lib/sync/proposals/same-person";

const NAME = "Roberts Izdomātais";
let next = 0;
const question = (subjectKey: string, gameId: number | null, after: object, sourceId = 1, entryId: number | null = 3): PersonQuestion =>
  ({ id: (next += 1), sourceId, kind: "unknown_person", subjectKey, gameId, after, entryId });
const roster = (birthDate: string, personId: string | null = null) => question(`who:entry:3|${personId ?? birthDate}`, null, { content: { name: NAME, birthDate, personId } });
const lineup = (gameId: number, pending: (string | null)[] = [], name = NAME) =>
  question(`who:game:${gameId}|lineup|main|home|a|0`, gameId, { content: { name, rowKind: "lineup" }, pending: pending.map((birthDate) => ({ sourceId: 1, name, birthDate })) });
const event = (gameId: number, personId: string | null = null) => question(`who:game:${gameId}|event|main|home|b|0`, gameId, { content: { name: NAME, rowKind: "event", personId } });
const coach = (gameId: number) => question(`who:game:${gameId}|staff|main|home|c|0`, gameId, { content: { name: NAME, rowKind: "staff" } });
const sizes = (questions: PersonQuestion[]) => samePersonGroups(questions).map((group) => group.length).sort();

describe("which questions are one person", () => {
  test("a roster row and the name in games: one group, headed by the roster row", () => {
    const rows = [lineup(1, ["2011-04-04"]), event(2), roster("2011-04-04")];
    const [group, ...rest] = samePersonGroups(rows);
    assert.deepEqual(rest, []);
    assert.equal(group[0], rows[2].id);
  });

  test("games without a roster question are one person; staff are apart from players", () => {
    assert.deepEqual(sizes([lineup(1), lineup(2), event(1), coach(1), coach(2)]), [2, 3]);
  });

  test("two identical goals of a name nothing tells apart may be namesakes; a roster row or a line-up says otherwise", () => {
    assert.deepEqual(sizes([event(1), event(1), event(2)]), [1, 1, 1]);
    assert.deepEqual(sizes([event(1), event(1), lineup(1)]), [3]);
    assert.deepEqual(sizes([roster("2011-04-04"), event(1), event(1)]), [3]);
  });

  test("two lineup rows of one name in one game: nothing is joined", () => {
    assert.deepEqual(sizes([lineup(1), lineup(1), lineup(2)]), [1, 1, 1]);
  });

  test("two roster namesakes: a protocol row joins only where the date it waited for names one of them", () => {
    assert.deepEqual(sizes([roster("2011-04-04"), roster("2012-05-05"), lineup(1, ["2011-04-04", "2012-05-05"]), event(2)]), [1, 1, 1, 1]);
    assert.deepEqual(sizes([roster("2011-04-04"), roster("2012-05-05"), lineup(1, ["2012-05-05"])]), [1, 2]);
  });

  test("a row that may be a player on file or a newcomer of the roster stays alone", () => {
    const withCandidate = (gameId: number, pending: (string | null)[]) => question(`who:game:${gameId}|lineup|main|home|a|0`, gameId, {
      content: { name: NAME, rowKind: "lineup" }, candidates: [{ id: 1 }], pending: pending.map((birthDate) => ({ sourceId: 1, name: NAME, birthDate })),
    });
    assert.deepEqual(sizes([roster("2012-12-12"), withCandidate(1, ["2012-12-12"]), withCandidate(2, ["2012-12-12"])]), [1, 1, 1]);
    assert.deepEqual(sizes([withCandidate(1, []), withCandidate(2, [])]), [2], "only the one on file: one question about him");
  });

  test("the two entries of one game are kept apart, in players and staff; the same entry joins across sides", () => {
    // Entry 3 is at home in game 1 and away in game 2; entry 4 plays it in game 1.
    const games = [{ homeEntryId: 3, awayEntryId: 4 }, { homeEntryId: null, awayEntryId: 3 }];
    const row = (gameId: number, kind: string, side: "home" | "away") => {
      const subjectKey = `who:game:${gameId}|${kind}|main|${side}|a|0`;
      return question(subjectKey, gameId, { content: { name: NAME, rowKind: kind } }, 1, questionEntryId(subjectKey, games[gameId - 1]));
    };
    const rows = [row(1, "lineup", "home"), row(1, "lineup", "away"), row(2, "lineup", "away"), row(1, "staff", "home"), row(1, "staff", "away")];
    assert.deepEqual(samePersonGroups(rows).map((group) => group.length).sort(), [1, 1, 1, 2]);
    assert.deepEqual(samePersonGroups(rows).find((group) => group.length === 2), [rows[0].id, rows[2].id]);
    assert.equal(questionEntryId("who:entry:7|x", undefined), 7);
  });

  test("an own goal's scorer is not of the side it counts for: it never joins by entry", () => {
    const game = { homeEntryId: 3, awayEntryId: 4 };
    const key = "who:game:1|event|main|away|a|0";
    assert.equal(questionEntryId(key, game, { content: { kind: "own_goal" } }), null);
    assert.equal(questionEntryId(key, game, { content: { kind: "goal" } }), 4);
  });

  test("a row whose entry cannot be told stays alone", () => {
    const unknown = (gameId: number) => question(`who:game:${gameId}|event|main|home|b|0`, gameId, { content: { name: NAME } }, 1, null);
    assert.deepEqual(sizes([unknown(1), unknown(2)]), [1, 1]);
  });

  test("two source numbers are two people; another connection and a lone surname are left apart", () => {
    assert.deepEqual(sizes([event(1, "10"), event(2, "11"), event(3, "10"), event(4)]), [1, 1, 2]);
    assert.deepEqual(sizes([roster("2011-04-04", "10"), event(1, "11")]), [1, 1]);
    const other = question("who:game:9|event|main|home|b|0", 9, { content: { name: NAME } }, 2);
    assert.deepEqual(sizes([event(1), other]), [1, 1]);
    assert.deepEqual(sizes([lineup(1, [], "Izdomātais"), lineup(2, [], "Izdomātais")]), [1, 1]);
  });
});
