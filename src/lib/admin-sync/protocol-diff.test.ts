import assert from "node:assert/strict";
import { describe, test } from "node:test";

import { diffProtocols, protocolChangeText, protocolPeople, protocolWaitingText, type ProtocolDiff } from "./protocol-diff";

// The difference between the stored protocol and the one a source gives, as the card of a replacement shows it.
// Invented names only.

const names = { players: { 1: "Jānis Ozols", 2: "Pēteris Kalniņš", 3: "Jānis Ozols" }, staff: { 7: "Aivars Zālītis" } };

const goal = (patch: Record<string, unknown> = {}) => ({
  kind: "goal", side: "home", playerId: 1, playerName: null, secondPlayerId: null, secondPlayerName: null,
  minute: 23, addedMinutes: null, second: null, sequence: 1, ...patch,
});
const lineup = (playerId: number, patch: Record<string, unknown> = {}) =>
  ({ side: "home", playerId, number: 7, isStarter: true, isCaptain: false, isGoalkeeper: false, ...patch });
const rows = (patch: Record<string, unknown> = {}) => ({ events: [], lineups: [], staff: [], referees: [], ...patch });
const waitingLineup = { rowKind: "lineup", row: { side: "home", name: "Toms Nezināmais", personId: null, number: 9, isStarter: false, isCaptain: false, isGoalkeeper: false } };

const marked = (lines: ProtocolDiff["was"]) => lines.filter((line) => line.mark !== "same").map((line) => [line.slot, line.mark]);

describe("diffProtocols", () => {
  test("only the author of a goal changed: one change, that slot marked in both columns", () => {
    const stored = rows({ events: [goal(), goal({ minute: 40, sequence: 2 })], lineups: [lineup(1), lineup(2)] });
    const next = rows({ events: [goal({ playerId: 2 }), goal({ minute: 40, sequence: 2 })], lineups: [lineup(1), lineup(2)] });
    const diff = diffProtocols({ rows: stored }, { rows: next, deferred: [] }, names);
    assert.deepEqual(diff.changes, [{ mark: "changed", label: "Vārti 23′ (mājinieki)", was: "Jānis Ozols", becomes: "Pēteris Kalniņš" }]);
    assert.deepEqual(marked(diff.was), [["goal|home|23|||#0", "changed"]]);
    assert.deepEqual(marked(diff.becomes), [["goal|home|23|||#0", "changed"]]);
    assert.equal(protocolChangeText(diff.changes[0]), "Vārti 23′ (mājinieki): bija Jānis Ozols, būs Pēteris Kalniņš");
  });

  test("a namesake put in another's place is a change, told apart by the number", () => {
    const diff = diffProtocols({ rows: rows({ events: [goal()] }) }, { rows: rows({ events: [goal({ playerId: 3 })] }) }, names);
    assert.deepEqual([diff.changes[0].was, diff.changes[0].becomes], ["Jānis Ozols (№ 1)", "Jānis Ozols (№ 3)"]);
  });

  test("a line-up player added and another removed", () => {
    const diff = diffProtocols({ rows: rows({ lineups: [lineup(1)] }) }, { rows: rows({ lineups: [lineup(2, { isStarter: false, isCaptain: true })] }) }, names);
    assert.deepEqual(diff.changes, [
      { mark: "removed", label: "Sastāvs, mājinieki", was: "Jānis Ozols · № 7", becomes: null },
      { mark: "added", label: "Sastāvs, mājinieki", was: null, becomes: "Pēteris Kalniņš · № 7, kapteinis, rezervē" },
    ]);
    assert.deepEqual(diff.changes.map(protocolChangeText), [
      "Sastāvs, mājinieki: bija Jānis Ozols · № 7, nebūs", "Sastāvs, mājinieki: būs Pēteris Kalniņš · № 7, kapteinis, rezervē",
    ]);
    assert.deepEqual([diff.was.map((line) => line.mark), diff.becomes.map((line) => line.mark)], [["removed"], ["added"]]);
  });

  test("a waiting row is shown as such, and its disappearance is a removal", () => {
    const kept = diffProtocols(null, { rows: rows(), deferred: [waitingLineup], questions: [{}] }, names);
    assert.equal(kept.becomes[0].waiting, true);
    assert.equal(kept.becomes[0].text, "Toms Nezināmais · № 9, rezervē — gaida atbildi");
    const gone = diffProtocols({ rows: rows(), deferred: [waitingLineup] }, { rows: rows(), deferred: [], questions: [] }, names);
    assert.deepEqual(gone.changes.map((change) => [change.was, change.becomes]), [["Toms Nezināmais · № 9, rezervē — gaida atbildi", null]]);
  });

  test("a shifted sequence number is no change, whatever the order of the stored rows", () => {
    const stored = rows({ events: [goal({ sequence: 2, playerId: 2 }), goal({ sequence: 1 })] });
    const next = rows({ events: [goal({ sequence: 4 }), goal({ sequence: 9, playerId: 2 })] });
    const diff = diffProtocols({ rows: stored }, { rows: next }, names);
    assert.deepEqual(diff.changes, []);
    assert.deepEqual(marked(diff.was), []);
  });

  test("two goals without a minute are numbered, and dropping the first leaves the second unchanged", () => {
    const both = rows({ events: [goal({ minute: null }), goal({ minute: null, playerId: 2, sequence: 2 })] });
    const diff = diffProtocols({ rows: both }, { rows: rows({ events: [goal({ minute: null, playerId: 2 })] }) }, names);
    assert.deepEqual(diff.was.map((line) => line.slot), ["goal|home||||#0", "goal|home||||#1"]);
    assert.deepEqual(diff.changes, [{ mark: "removed", label: "Vārti (mājinieki)", was: "Jānis Ozols", becomes: null }]);
  });

  test("assist, substitution, stored names, staff and referees as text", () => {
    const diff = diffProtocols(null, {
      rows: rows({
        events: [
          goal({ secondPlayerName: "Kārlis Viesis", addedMinutes: 2, minute: 45, side: "away" }),
          goal({ kind: "substitution", playerId: 1, secondPlayerId: 2, minute: 60, sequence: 2 }),
        ],
        staff: [{ side: "home", staffId: 7, roleText: "treneris" }],
        referees: [{ name: "Andris Bērzs", roleText: "galvenais" }],
      }),
    }, names);
    assert.deepEqual(diff.becomes.map((line) => [line.section, line.label, line.text]), [
      ["events", "Vārti 45+2′ (viesi)", "Jānis Ozols (piespēle: Kārlis Viesis)"],
      ["events", "Maiņa 60′ (mājinieki)", "Jānis Ozols ↔ Pēteris Kalniņš"],
      ["staff", "Vadība, mājinieki", "Aivars Zālītis, treneris"],
      ["referees", "Tiesnesis (galvenais)", "Andris Bērzs"],
    ]);
    assert.equal(diff.changes.length, 4);
    assert.deepEqual(diff.was, []);
  });

  test("questions the replacement asks, and waiting rows it asks nothing about", () => {
    const asked = diffProtocols(null, { rows: rows(), deferred: [waitingLineup], questions: [{}, {}] }, names);
    assert.deepEqual([asked.waitingQuestions, asked.unaskedRows], [2, []]);
    assert.equal(protocolWaitingText(asked), "Pēc piemērošanas būs jāatbild uz jautājumiem: 2.");
    const unasked = diffProtocols(null, { rows: rows(), deferred: [waitingLineup] }, names);
    assert.deepEqual([unasked.waitingQuestions, unasked.unaskedRows], [0, ["Toms Nezināmais · № 9, rezervē"]]);
    assert.deepEqual([unasked.becomes, unasked.changes], [[], []], "a row nobody will write is not offered as new");
    assert.match(protocolWaitingText(unasked) ?? "", /^Netiks ierakstītas.*Toms Nezināmais/);
    assert.equal(protocolWaitingText(diffProtocols(null, { rows: rows(), deferred: [] }, names)), null);
  });

  test("an older «protocol changed» with waiting rows and no questions says that applying writes nothing", () => {
    const after = { rows: rows(), deferred: [waitingLineup] };
    assert.match(protocolWaitingText(diffProtocols(null, after, names, { needsQuestions: true })) ?? "", /nevar piemērot.*Toms Nezināmais/);
    assert.equal(protocolWaitingText(diffProtocols(null, { ...after, deferred: [] }, names, { needsQuestions: true })), null);
    assert.equal(protocolWaitingText(diffProtocols(null, { ...after, questions: [{}] }, names, { needsQuestions: true })), "Pēc piemērošanas būs jāatbild uz jautājumiem: 1.");
  });

  test("unknown or older stored shapes are read as empty", () => {
    for (const value of [null, {}, { rows: {} }, { rows: null, deferred: [null, { rowKind: "x" }] }]) {
      const diff = diffProtocols(value, value, names);
      assert.deepEqual([diff.changes, diff.was, diff.becomes], [[], [], []]);
    }
  });

  test("the people of one side of a proposal, waiting events included", () => {
    const side = {
      rows: rows({ events: [goal({ secondPlayerId: 2 })], lineups: [lineup(3)], staff: [{ side: "home", staffId: 7, roleText: null }] }),
      deferred: [{ rowKind: "event", row: goal({ side: null, playerId: 4 }) }],
    };
    assert.deepEqual(protocolPeople(side), { players: [1, 2, 4, 3], staff: [7] });
    assert.deepEqual(protocolPeople(null), { players: [], staff: [] });
  });
});
