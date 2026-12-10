import assert from "node:assert/strict";
import { test } from "node:test";

import { runHref, sourceIdsOfHref } from "./run-href";
import { runProgress } from "./run-progress";

const states = (...args: Parameters<typeof runProgress>) => runProgress(...args).map((item) => [item.sourceId, item.state]);

test("while a run goes: read, being read, waiting; a list that failed shows at once", () => {
  assert.deepEqual(states([1, 2, 3], [], true), [[1, "waiting"], [2, "waiting"], [3, "waiting"]]);
  assert.deepEqual(states([1, 2, 3], [{ sourceId: 1, status: "running" }, { sourceId: 2, status: "running" }], true),
    [[1, "read"], [2, "reading"], [3, "waiting"]]);
  assert.deepEqual(states([1, 2], [{ sourceId: 1, status: "error" }, { sourceId: 2, status: "running" }], true), [[1, "error"], [2, "reading"]]);
});

test("a finished or cut-off run, with or without the list of planned connections", () => {
  assert.deepEqual(states([], [{ sourceId: 2, status: "success" }, { sourceId: 5, status: "partial" }], false), [[2, "done"], [5, "partial"]]);
  assert.deepEqual(states([2, 5], [{ sourceId: 2, status: "running" }], false), [[2, "error"], [5, "skipped"]]);
});

test("the address of a run carries its connections; anything else in it is ignored", () => {
  assert.equal(runHref(7, [1, 4]), "/admin/ielade/parbaude?run=7&avoti=1.4");
  assert.equal(runHref(7), "/admin/ielade/parbaude?run=7");
  assert.deepEqual(sourceIdsOfHref("1.4.x..-2"), [1, 4]);
  assert.deepEqual(sourceIdsOfHref(undefined), []);
});
