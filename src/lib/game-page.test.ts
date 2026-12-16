import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { test } from "node:test";

import {
  gameFlow, isNamed, lineupMarks, minuteLabel, opponentMarks, orderStaff, pickOpponentProtocol, playerMarks, sharedNames, splitLineup, staffHeading,
  type GameLine, type LineupPlayer,
} from "./game-page";

const line = (over: Partial<GameLine> & Pick<GameLine, "id" | "kind" | "side">): GameLine => ({
  sequence: null, playerId: null, who: null, secondPlayerId: null, second: null, minute: null, addedMinutes: null, ...over,
});

test("the score after each goal follows the protocol order, own goals and 10 m penalties included", () => {
  const flow = gameFlow([
    line({ id: 3, sequence: 3, kind: "own_goal", side: "away" }),
    line({ id: 1, sequence: 1, kind: "penalty_goal_10m", side: "home" }),
    line({ id: 2, sequence: 2, kind: "yellow", side: "away" }),
    line({ id: 4, sequence: 4, kind: "goal", side: "home" }),
  ]);
  assert.deepEqual(flow.map((item) => [item.id, item.score]), [[1, "1:0"], [2, null], [3, "1:1"], [4, "2:1"]]);
});

test("lines without a sequence come after the numbered ones, then by record number", () => {
  const flow = gameFlow([line({ id: 9, kind: "goal", side: "home" }), line({ id: 5, sequence: 7, kind: "goal", side: "away" }), line({ id: 2, kind: "goal", side: "away" })]);
  assert.deepEqual(flow.map((item) => item.id), [5, 2, 9]);
});

test("minutes: added time and a missing minute", () => {
  assert.equal(minuteLabel(45, 2), "45+2'");
  assert.equal(minuteLabel(12, 0), "12'");
  assert.equal(minuteLabel(null, null), "—");
});

test("a player's marks: goal, card, coming on and going off, in game order", () => {
  const flow = gameFlow([
    line({ id: 1, sequence: 1, kind: "goal", side: "home", playerId: 7, minute: 10 }),
    line({ id: 2, sequence: 2, kind: "substitution", side: "home", playerId: 8, secondPlayerId: 7, minute: 60 }),
    line({ id: 3, sequence: 3, kind: "yellow", side: "home", playerId: 8, minute: 70 }),
  ]);
  assert.deepEqual(playerMarks(7, flow), [{ kind: "goal", label: "10'" }, { kind: "off", label: "60'" }]);
  assert.deepEqual(playerMarks(8, flow), [{ kind: "on", label: "60'" }, { kind: "yellow", label: "70'" }]);
  assert.deepEqual(playerMarks(99, flow), []);
});

const player = (playerId: number, number: number | null, isStarter: boolean | null): LineupPlayer => ({ playerId, number, name: `P${playerId}`, isGoalkeeper: false, isCaptain: false, isStarter });

test("an own goal is marked as one, not as a goal scored", () => {
  const flow = gameFlow([line({ id: 1, sequence: 1, kind: "own_goal", side: "away", playerId: 7, minute: 5 })]);
  assert.deepEqual(playerMarks(7, flow), [{ kind: "own_goal", label: "5'" }]);
});

test("starters and reserves; a source that did not split them gives one list", () => {
  const split = splitLineup([player(1, 9, false), player(2, 3, true), player(3, 1, true)]);
  assert.deepEqual(split.starters.map((item) => item.playerId), [3, 2]);
  assert.deepEqual(split.reserves.map((item) => item.playerId), [1]);
  const unsplit = splitLineup([player(1, 9, null), player(2, 3, null)]);
  assert.deepEqual(unsplit.starters.map((item) => item.playerId), [2, 1]);
  assert.deepEqual(unsplit.reserves, []);
});

test("the head coach comes first, the others stay in the entered order", () => {
  const rows = [{ role: "Treneris" }, { role: "Galvenais treneris" }, { role: null }];
  assert.deepEqual(orderStaff(rows).map((row) => row.role), ["Galvenais treneris", "Treneris", null]);
});

test("one person is called head coach only when the role says so", () => {
  assert.equal(staffHeading([{ role: "Galvenā trenere" }]), "Galvenais treneris");
  assert.equal(staffHeading([{ role: "Vārtsargu treneris" }]), "Vārtsargu treneris");
  assert.equal(staffHeading([{ role: null }]), "Treneris");
  assert.equal(staffHeading([{ role: null }, { role: null }]), "Treneri");
});

const read = (file: string) => readFileSync(path.join(process.cwd(), "src", file), "utf8");

test("the game page is hidden: noindex, out of the sitemap, the search and robots.txt's rules", () => {
  assert.match(read("app/speles/[id]/page.tsx"), /robots: \{ index: false, follow: false \}/);
  for (const file of ["app/sitemap.ts", "components/site-search.tsx", "lib/site-menu.ts"]) {
    assert.doesNotMatch(read(file), /speles\/\$\{|gamePagePath|loadGamePage/, file);
  }
  assert.doesNotMatch(read("app/robots.ts"), /speles/);
});

test("an opponent's marks are matched by name on their own side; an own goal stands on the other side", () => {
  const flow = gameFlow([
    line({ id: 1, sequence: 1, kind: "goal", side: "away", who: "Jānis Viesis", second: "Pēteris Otrais" }),
    line({ id: 2, sequence: 2, kind: "own_goal", side: "home", who: "Jānis Viesis" }),
    line({ id: 3, sequence: 3, kind: "yellow", side: "home", who: "Jānis Viesis" }),
    line({ id: 4, sequence: 4, kind: "substitution", side: "away", who: "Pēteris Otrais", second: "Jānis Viesis" }),
  ]);
  assert.deepEqual(opponentMarks("janis  viesis", "away", flow).map((mark) => mark.kind), ["goal", "own_goal", "off"]);
  assert.deepEqual(opponentMarks("Pēteris Otrais", "away", flow).map((mark) => mark.kind), ["on"]);
  const listed = (name: string): LineupPlayer => ({ playerId: null, number: null, name, isGoalkeeper: false, isCaptain: false, isStarter: null });
  const namesakes = [listed("Jānis Viesis"), listed("janis viesis")];
  assert.deepEqual(namesakes.map(lineupMarks(namesakes, "away", flow)), [[], []], "namesakes get no marks");
  assert.equal(lineupMarks([namesakes[0]], "away", flow)(namesakes[0]).length, 3);
  assert.deepEqual([...sharedNames([{ name: "Jānis Viesis" }, { name: "janis viesis" }, { name: "Cits" }])], ["janis viesis"]);
});

test("of two copies the one naming more people of the game is shown, then one with people, then the first source", () => {
  const copy = (sourceId: number, names: string[]) => ({
    sourceId,
    data: {
      version: 1 as const, opponentId: 1, externalId: String(sourceId), url: "u", coaches: [],
      players: names.map((name, order) => ({ name, personId: null, number: null, isStarter: null, isCaptain: false, isGoalkeeper: false, order })),
    },
  });
  const lines = [line({ id: 1, kind: "goal", side: "away", who: "Viesis Viens" })];
  const shown = (copies: ReturnType<typeof copy>[]) => pickOpponentProtocol(copies, "away", lines)?.externalId;
  assert.equal(shown([copy(1, ["Cits"]), copy(2, ["Viesis Viens"])]), "2");
  assert.equal(shown([copy(1, []), copy(2, ["Cits"])]), "2");
  assert.equal(shown([copy(2, ["Cits"]), copy(1, ["Vēl viens"])]), "1");
  assert.equal(shown([]), undefined);
});

test("a dash in place of a name is no name", () => {
  assert.deepEqual(["-", " – ", "—", "", "  "].map(isNamed), [false, false, false, false, false]);
  assert.deepEqual(["Anna Paraugs-Otrā", "A"].map(isNamed), [true, true]);
});
