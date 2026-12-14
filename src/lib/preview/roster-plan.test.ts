import assert from "node:assert/strict";
import { describe, test } from "node:test";

import { APPROXIMATE_DATE_NOTE, type MatchablePlayer, noteWithApproximateDate } from "@/lib/preview/person-match";
import {
  type Answers, buildRosterPlan, confirmSuggested, initialAnswers, previewLines, resolvePlan, rosterChange, type RosterRowState, rowStatus, splitSureRows,
} from "@/lib/preview/roster-plan";

// The preview of a pasted roster without the database: who each row may be, when the preview picks by itself (only
// name + exact date, one player, date not approximate), and what the admin must answer. Made-up people.

const SCOPE = { kind: "team", teamId: 7, seasonId: 3 } as const;
const ORIGIN = { kind: "paste" } as const;

function player(id: number, name: string, birthdate: string, values: Partial<MatchablePlayer> = {}): MatchablePlayer {
  return { id, name, birthdate, adminNote: null, status: "active", nameVariants: [], ...values };
}

const OLDER = player(1, "Pēteris Paraugs", "2011-03-14", { adminNote: "vecākais" });
const YOUNGER = player(2, "Pēteris Paraugs", "2012-08-02", { adminNote: "jaunākais" });
const KEEPER = player(3, "Kārlis Izdomātais", "2011-11-30");
const GUESSED = player(4, "Roberts Aptuvenais", "2013-01-01", { adminNote: APPROXIMATE_DATE_NOTE });
const RENAMED = player(5, "Aleksandrs Garais", "2012-02-02", { nameVariants: ["Saša Garais"] });
const PLAYERS = [OLDER, YOUNGER, KEEPER, GUESSED, RENAMED];
const ROSTER: RosterRowState[] = [
  { id: 11, playerId: OLDER.id, number: 9, position: null, hasLeft: false },
  { id: 12, playerId: KEEPER.id, number: 1, position: "Vārtsargs", hasLeft: true },
];

function plan(text: string, players = PLAYERS, rosterRows = ROSTER) {
  return buildRosterPlan(SCOPE, previewLines(text), { players, rosterRows }, ORIGIN);
}

describe("who each row is", () => {
  test("two namesakes and a row with the name only: a question with both, their dates and notes, nothing picked", () => {
    const built = plan("Pēteris Paraugs Nr 10");
    const [row] = built.rows;
    assert.equal(row.autoPlayerId, null);
    assert.equal(row.suggestedId, null);
    assert.deepEqual(row.candidates.map((candidate) => [candidate.id, candidate.birthdate, candidate.adminNote, candidate.inRoster]), [
      [OLDER.id, "2011-03-14", "vecākais", true],
      [YOUNGER.id, "2012-08-02", "jaunākais", false],
    ]);
    assert.equal(rowStatus(built, row, {}), "waiting");
  });

  test("the exact birthdate picks the right namesake; two lines with the same name are two rows", () => {
    const { rows } = plan("Pēteris Paraugs 02.08.2012\nParaugs Pēteris 14.03.2011");
    assert.deepEqual(rows.map((row) => row.autoPlayerId), [YOUNGER.id, OLDER.id]);
  });

  test("the same person is not picked for two rows by itself; equal rows get different keys", () => {
    const { rows } = plan("Pēteris Paraugs 02.08.2012\nPēteris Paraugs 02.08.2012");
    assert.deepEqual(rows.map((row) => row.autoPlayerId), [YOUNGER.id, null]);
    assert.notEqual(rows[0].key, rows[1].key);
    assert.match(rows[0].key, /^who:team:7:3\|/);
  });

  test("a birth year alone, an approximate date and another date are no signs", () => {
    const [byYear] = plan("Pēteris Paraugs 2012").rows;
    assert.equal(byYear.autoPlayerId, null);
    assert.match(byYear.line.note ?? "", /2012/);

    const [approximate] = plan("Roberts Aptuvenais 01.01.2013").rows;
    assert.deepEqual([approximate.autoPlayerId, approximate.suggestedId, approximate.candidates[0].approximateDate], [null, null, true]);

    const [otherDate] = plan("Kārlis Izdomātais 01.01.2010").rows;
    assert.deepEqual([otherDate.autoPlayerId, otherDate.suggestedId], [null, null]);
  });

  test("one name match without a date is only a hint; a name variant counts as the name", () => {
    const [keeper] = plan("Kārlis Izdomātais Nr 1").rows;
    assert.deepEqual([keeper.autoPlayerId, keeper.suggestedId], [null, KEEPER.id]);

    const [variant] = plan("Saša Garais 02.02.2012").rows;
    assert.deepEqual([variant.autoPlayerId, variant.candidates[0].byVariant], [RENAMED.id, true]);
  });

  test("a surname alone is a question listing everyone with it, this roster first", () => {
    const [row] = plan("Paraugs Nr 4").rows;
    assert.equal(row.autoPlayerId, null);
    assert.deepEqual(row.candidates.map((candidate) => candidate.id), [OLDER.id, YOUNGER.id]);
  });

  test("a name nobody has starts as a new player with status 'aktīvs': the roster is our team's", () => {
    const built = plan("Ieva Jaunā 01.02.2015");
    assert.deepEqual(initialAnswers(built), {
      [built.rows[0].key]: { kind: "new", name: "Ieva Jaunā", birthdate: "01.02.2015.", status: "active", approximateDate: false },
    });
  });

  test("the row version changes when a namesake appears or the roster row changes", () => {
    const before = plan("Pēteris Paraugs").rows[0].version;
    assert.equal(plan("Pēteris Paraugs").rows[0].version, before);
    assert.notEqual(plan("Pēteris Paraugs", [...PLAYERS, player(9, "Pēteris Paraugs", "2014-05-05")]).rows[0].version, before);
    assert.notEqual(plan("Pēteris Paraugs", PLAYERS, [{ ...ROSTER[0], number: 99 }, ROSTER[1]]).rows[0].version, before);
  });
});

describe("answers", () => {
  const built = plan("Pēteris Paraugs\nPēteris Paraugs\nKārlis Izdomātais\nIeva Jaunā");
  const [first, second, keeper, fresh] = built.rows;

  test("'Apstiprināt ieteiktos' answers only single-candidate rows; namesakes stay open", () => {
    const answers = confirmSuggested(built, initialAnswers(built));
    assert.deepEqual(answers[keeper.key], { kind: "player", playerId: KEEPER.id });
    assert.equal(answers[first.key], undefined);
    assert.equal(answers[second.key], undefined);
  });

  test("every row must be answered, with a candidate, a complete new player or 'neimportēt'", () => {
    const base: Answers = {
      [first.key]: { kind: "player", playerId: OLDER.id },
      [second.key]: { kind: "player", playerId: YOUNGER.id },
      [keeper.key]: { kind: "skip" },
      [fresh.key]: { kind: "new", name: "Ieva Jaunā", birthdate: "01.02.2015", status: "active", approximateDate: true },
    };
    const resolved = resolvePlan(built, base);
    assert.ok("ok" in resolved);
    assert.deepEqual(resolved.ok.map((row) => row.person.kind), ["player", "player", "new"]);
    assert.deepEqual(resolved.ok[2].person, { kind: "new", name: "Ieva Jaunā", birthdate: "2015-02-01", status: "active", approximateDate: true });

    const unanswered = Object.fromEntries(Object.entries(base).filter(([key]) => key !== second.key));
    assert.match((resolvePlan(built, unanswered) as { error: string }).error, /jāatbild/);
    assert.match((resolvePlan(built, { ...base, [second.key]: { kind: "player", playerId: KEEPER.id } }) as { error: string }).error, /nav starp piedāvātajiem/);
    assert.match((resolvePlan(built, { ...base, [second.key]: { kind: "player", playerId: OLDER.id } }) as { error: string }).error, /divām rindām/);
    assert.match((resolvePlan(built, { ...base, [fresh.key]: { ...base[fresh.key], birthdate: "" } as Answers[string] }) as { error: string }).error, /dzimšanas datumu/);
  });

  test("roster changes: the text fills in, an empty field keeps the stored value, one who left comes back", () => {
    const [line] = previewLines("Kārlis Izdomātais Nr 12");
    assert.deepEqual(rosterChange(line, ROSTER[1]), {
      kind: "update",
      before: { number: 1, position: "Vārtsargs", hasLeft: true },
      after: { number: 12, position: "Vārtsargs", hasLeft: false },
    });
    const [same] = previewLines("Pēteris Paraugs Nr 9");
    assert.deepEqual(rosterChange(same, ROSTER[0]), { kind: "none" });
    assert.deepEqual(rosterChange(same, null), { kind: "add", after: { number: 9, position: null, hasLeft: false } });
  });

  test("the approximate-date marker is added once", () => {
    assert.equal(noteWithApproximateDate(null, true), APPROXIMATE_DATE_NOTE);
    assert.equal(noteWithApproximateDate(`x; ${APPROXIMATE_DATE_NOTE}`, true), `x; ${APPROXIMATE_DATE_NOTE}`);
    assert.equal(noteWithApproximateDate(null, false), null);
  });
});

describe("pasted lines that cannot be saved as they are", () => {
  const built = plan("Jānis Izdomājums 02.03.2011. Nr 7\nOskars Paraudziņš Nr 8\nblablabla\nTrešais Bezdatuma\nIzdomātais Nr 1\nViesis 05.05.2012.");
  const [dated, undated, junk, third, surname, oneWordDated] = built.rows;

  test("one word, no date and nobody it could be: not recognised, not made a new player by itself", () => {
    const answers = initialAnswers(built);
    assert.equal(answers[junk.key], undefined);
    assert.equal(rowStatus(built, junk, answers), "unrecognized");
    // A surname somebody on file has stays a question about that player; a date makes one word a person.
    assert.deepEqual([surname.unrecognized, rowStatus(built, surname, answers)], [false, "waiting"]);
    assert.equal(oneWordDated.unrecognized, false);
    // What the admin types in «Pievienot manuāli» is a name, however short.
    const manual = buildRosterPlan(SCOPE, previewLines("Viesis"), { players: PLAYERS, rosterRows: ROSTER }, { kind: "manual" });
    assert.equal(manual.rows[0].unrecognized, false);
  });

  test("a new player without a date is not said to be saved, and every such line is named", () => {
    const answers = initialAnswers(built);
    assert.equal(rowStatus(built, dated, answers), "save");
    assert.equal(rowStatus(built, undated, answers), "incomplete");
    assert.equal(rowStatus(built, third, answers), "incomplete");
    const { error } = resolvePlan(built, answers) as { error: string };
    assert.deepEqual(error.split("\n").map((line) => line.split(":")[0]), [
      "2. rinda (Oskars Paraudziņš)", "3. rinda (blablabla)", "4. rinda (Trešais Bezdatuma)", "5. rinda (Izdomātais)",
    ]);
    assert.match(error, /3\. rinda \(blablabla\): nav atpazīts/);
  });
});

describe("rows that need no choice are folded away", () => {
  // Sure (name + date), a namesake question, a hint without a date, nobody on file (a new player), sure again.
  const text = "Pēteris Paraugs 02.08.2012\nPēteris Paraugs\nKārlis Izdomātais\nJana Nezināmā 01.01.2012\nSaša Garais 02.02.2012";

  test("only the reliable picks are folded; every row that asks something stays open", () => {
    const built = plan(text);
    const { sure, open } = splitSureRows(built, new Set());
    assert.deepEqual(sure.map((row) => row.line.lineNumber), [1, 5]);
    assert.deepEqual(open.map((row) => row.line.lineNumber), [2, 3, 4]);
  });

  test("a row that came back out of date is open", () => {
    const built = plan(text);
    const { sure, open } = splitSureRows(built, new Set([built.rows[0].key]));
    assert.deepEqual(sure.map((row) => row.line.lineNumber), [5]);
    assert.deepEqual(open.map((row) => row.line.lineNumber), [1, 2, 3, 4]);
  });
});
