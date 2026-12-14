import assert from "node:assert/strict";
import { describe, test } from "node:test";

import {
  assignOccurrences, bindNewGame, canonicalJson, newGameKey, renameNewGameSide, rowContentHash, sameCanonical, sweepScopeOf,
  whoEntryKey, whoGameKey,
} from "./keys";

describe("canonical JSON", () => {
  test("keys in any order give the same text; null and undefined are the same nothing", () => {
    assert.equal(canonicalJson({ b: 1, a: { d: [1, { y: 2, x: 1 }], c: null } }), canonicalJson({ a: { c: null, d: [1, { x: 1, y: 2 }] }, b: 1 }));
    assert.ok(sameCanonical(undefined, null));
    assert.ok(!sameCanonical({ home: 1, away: 0 }, { home: 0, away: 1 }));
  });
});

describe("occurrence numbers", () => {
  const goal = (sequence: number, name: string, minute: number | null) => ({
    sequence, occurrence: { rowKind: "event" as const, role: "main" as const, side: "home" as const, hash: rowContentHash({ kind: "goal", side: "home", name, minute }) },
  });

  test("two goals without a minute written the same way get 0 and 1, in source order whatever the input order", () => {
    const rows = [goal(7, "Jānis Ozoliņš", null), goal(3, "Jānis Ozoliņš", null)];
    assert.deepEqual(assignOccurrences(rows).map((row) => [row.sequence, row.n]), [[7, 1], [3, 0]]);
  });

  test("a row added before others does not move their numbers (keys stay across protocol versions)", () => {
    const first = assignOccurrences([goal(1, "Jānis Ozoliņš", null), goal(2, "Jānis Ozoliņš", null)]);
    const second = assignOccurrences([goal(0, "Pēteris Kalns", 5), goal(2, "Jānis Ozoliņš", null), goal(4, "Jānis Ozoliņš", null)]);
    const keys = (rows: typeof first) => rows.filter((row) => row.sequence !== 0).map((row) => whoGameKey(12, { ...row.occurrence, n: row.n }));
    assert.deepEqual(keys(first), keys(second));
    assert.match(keys(first)[1], /^who:game:12\|event\|main\|home\|[0-9a-f]{16}\|1$/);
  });

  test("the name's word order and case do not change the hash; the minute and a lineup number do", () => {
    assert.equal(rowContentHash({ kind: "goal", side: "home", name: "Ozoliņš Jānis", minute: 3 }), rowContentHash({ kind: "goal", side: "home", name: "jānis ozoliņš", minute: 3 }));
    assert.notEqual(rowContentHash({ kind: "goal", side: "home", name: "Jānis Ozoliņš", minute: 3 }), rowContentHash({ kind: "goal", side: "home", name: "Jānis Ozoliņš", minute: 4 }));
    assert.notEqual(rowContentHash({ kind: "lineup", side: "home", name: "Jānis Ozoliņš", number: 7 }), rowContentHash({ kind: "lineup", side: "home", name: "Jānis Ozoliņš", number: 8 }));
  });
});

describe("question keys", () => {
  test("new game keys: by number, else by date, time (empty when unknown) and sides", () => {
    assert.equal(newGameKey({ sourceType: "lff", externalId: "9001", date: "2026-05-02", time: "10:00" }, "e1-o50"), "newgame:lff|9001");
    assert.equal(newGameKey({ sourceType: "lff", externalId: null, date: "2026-05-02", time: null }, "e1-o50"), "newgame:2026-05-02||e1-o50");
  });

  test("an entry roster row: by number, else name + date, else name + row", () => {
    assert.equal(whoEntryKey(3, { personId: "77", name: "Pēteris Kalns", birthDate: null, sequence: 1 }), "who:entry:3|77");
    assert.equal(whoEntryKey(3, { personId: null, name: "Pēteris Kalns", birthDate: "2011-05-05", sequence: 1 }), "who:entry:3|kalns peteris+2011-05-05");
    assert.equal(whoEntryKey(3, { personId: null, name: "Pēteris Kalns", birthDate: null, sequence: 4 }), "who:entry:3|kalns peteris+4");
  });

  test("a question about a game created in the same write gets its key from the new id", () => {
    const occurrence = { rowKind: "lineup" as const, role: "main" as const, side: "away" as const, hash: "abc", n: 0 };
    const bound = bindNewGame({ sourceId: 1, gameId: null, kind: "unknown_person", subjectKey: "", newGameKey: { kind: "who", occurrence }, message: "", before: null, after: null }, 44);
    assert.equal(bound.subjectKey, "who:game:44|lineup|main|away|abc|0");
    assert.equal(bound.gameId, 44);
    assert.equal("newGameKey" in bound, false);
  });

  test("sweep scopes: list questions need the whole list, protocol ones the protocol, roster ones the roster", () => {
    assert.deepEqual(sweepScopeOf("newgame:lff|9001", "no_time"), { kind: "list" });
    assert.deepEqual(sweepScopeOf("game:5|venue", "manual_differs"), { kind: "list" });
    assert.deepEqual(sweepScopeOf("game:5|protocol", "protocol_changed"), { kind: "protocol", gameId: 5 });
    assert.deepEqual(sweepScopeOf("who:game:5|event|main|home|abc|0", "unknown_person"), { kind: "protocol", gameId: 5 });
    assert.deepEqual(sweepScopeOf("who:entry:3|77", "roster_missing"), { kind: "roster", entryId: 3 });
    assert.deepEqual(sweepScopeOf("entryroster:9|position", "manual_differs", 3), { kind: "roster", entryId: 3 });
    assert.equal(sweepScopeOf("game:5|reread", "reread"), null);
  });
});

describe("a «new game» key after a side is renamed", () => {
  const opponent = (opponentId: number) => ({ kind: "opponent" as const, opponentId });
  const entry = (entryId: number) => ({ kind: "entry" as const, entryId });

  test("the side is replaced where it stands; the other side, the date and the time stay", () => {
    assert.equal(renameNewGameSide("newgame:2026-05-02|10:00|e1-o50", opponent(50), opponent(7)), "newgame:2026-05-02|10:00|e1-o7");
    assert.equal(renameNewGameSide("newgame:2026-05-02|10:00|o50-e1", opponent(50), entry(9)), "newgame:2026-05-02|10:00|e9-e1");
    assert.equal(renameNewGameSide("newgame:2026-05-02||e1-o50", opponent(50), opponent(7)), "newgame:2026-05-02||e1-o7", "no time");
  });

  test("not that side, a longer number, a key by game number or with an unknown side: nothing", () => {
    assert.equal(renameNewGameSide("newgame:2026-05-02|10:00|e1-o500", opponent(50), opponent(7)), null);
    assert.equal(renameNewGameSide("newgame:2026-05-02|10:00|e50-o1", opponent(50), opponent(7)), null, "an entry is not an opponent");
    assert.equal(renameNewGameSide("newgame:lff|9001", opponent(50), opponent(7)), null);
    assert.equal(renameNewGameSide("newgame:2026-05-02|10:00|e1-?fk o50", opponent(50), opponent(7)), null);
  });
});
