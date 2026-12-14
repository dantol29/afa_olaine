import assert from "node:assert/strict";
import { test } from "node:test";

import { type BlockingQuestion, waitingGames, waitingLines } from "./waiting-games";

const game = (date: string) => ({ date, time: "10:00", home: "Mājas", away: "Viesi" });
const question = (over: Partial<BlockingQuestion>): BlockingQuestion => ({
  sourceId: 1, kind: "unknown_opponent", subjectKey: "a", status: "applied", resolvedAt: 200, before: { games: [game("2026-06-01")] }, ...over,
});
const find = (questions: BlockingQuestion[], loadedAt: [number, number][] = [[1, 100], [2, 100]]) =>
  waitingGames(questions, new Map(loadedAt), new Set([1, 2]));

test("answered after the last load: its games wait; answered before it: nothing", () => {
  assert.deepEqual(find([question({})]), { sourceIds: [1], games: 1, more: false, openQuestions: 0 });
  assert.equal(find([question({})], [[1, 300]]), null);
  assert.equal(find([question({ status: "open", resolvedAt: null })]), null);
});

test("a game still held back by another question is not counted", () => {
  const venue = question({ kind: "unknown_venue", subjectKey: "v", status: "open", resolvedAt: null });
  assert.equal(find([question({}), venue]), null);
  assert.deepEqual(find([question({ before: { games: [game("2026-06-01"), game("2026-06-08")] } }), venue]),
    { sourceIds: [1], games: 1, more: false, openQuestions: 1 });
});

test("the same question of another connection, settled by the same answer, is read too and its game counted once", () => {
  assert.deepEqual(find([question({}), question({ sourceId: 2, status: "outdated" })]), { sourceIds: [1, 2], games: 1, more: false, openQuestions: 0 });
  assert.equal(find([question({ status: "outdated" })]), null, "out of date by itself is not an answer");
});

test("a venue question without waiting games holds nothing; \"which team is ours\" waits with an unknown number", () => {
  assert.equal(find([question({ kind: "unknown_venue", before: { name: "Laukums" } })]), null);
  const found = find([question({ kind: "our_team_unknown", before: {} })])!;
  assert.deepEqual(found, { sourceIds: [1], games: 0, more: true, openQuestions: 0 });
  assert.equal(waitingLines(found)[0], "Gaidošo spēļu skaits būs zināms tikai pēc ielādes.");
});

test("the words: one and many games, and the questions still open", () => {
  assert.equal(waitingLines({ sourceIds: [1], games: 21, more: false, openQuestions: 0 })[0], "Ielādi gaida 21 spēle.");
  const lines = waitingLines({ sourceIds: [1], games: 11, more: false, openQuestions: 2 });
  assert.equal(lines[0], "Ielādi gaida 11 spēles.");
  assert.match(lines[1], /aiztur spēles: 2\./);
});
