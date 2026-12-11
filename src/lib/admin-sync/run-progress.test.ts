import assert from "node:assert/strict";
import { test } from "node:test";

import type { LiveProgress } from "@/lib/sync/run/live-progress";

import { runHref, sourceIdsOfHref } from "./run-href";
import { runProgress, runStage, unknownProgressText } from "./run-progress";

const states = (...args: Parameters<typeof runProgress>) => runProgress(...args).map((item) => [item.sourceId, item.state]);

const row = (sourceId: number, status = "running") => ({ sourceId, status });
const source = (sourceId: number, listRead: boolean, protocols = 0, protocolsRead = 0) => ({ sourceId, listRead, protocols, protocolsRead });

test("while the lists are read: read, being read, waiting; a list that failed shows at once", () => {
  assert.deepEqual(states([1, 2, 3], [], true), [[1, "waiting"], [2, "waiting"], [3, "waiting"]]);
  const live: LiveProgress = { step: "lists", sources: [source(1, true), source(2, false), source(3, false)], current: { kind: "list", sourceId: 2, page: 2, pages: 2 } };
  assert.deepEqual(states([1, 2, 3], [row(1), row(2)], true, live), [[1, "listRead"], [2, "list"], [3, "waiting"]]);
  assert.deepEqual(states([1, 2], [row(1, "error"), row(2)], true, live), [[1, "error"], [2, "list"]]);
  assert.deepEqual(runStage(live, (id) => `avots ${id}`), {
    step: "Solis 1 no 3: saraksti — nolasīti 1 no 3", current: "Tagad: avots 2, saraksta lapa 2 no 2", percent: null, remaining: null,
  });
});

test("while protocols are read: the connection being read is not the last one started", () => {
  const live: LiveProgress = {
    step: "protocols", sources: [source(1, true, 8, 3), source(2, true, 4, 0), source(3, true, 0, 0)],
    current: { kind: "protocol", sourceId: 1, game: "Mājas – Viesi", date: "2026-05-31" },
  };
  const items = runProgress([1, 2, 3], [row(1), row(2), row(3)], true, live);
  assert.deepEqual(items.map((item) => item.label), ["lasa protokolus (3 no 8)", "saraksts nolasīts, protokoli gaida", "nolasīts, gaida ierakstīšanu"]);
  const stage = runStage(live, String);
  assert.deepEqual([stage.step, stage.percent, stage.remaining], ["Solis 2 no 3: protokoli — 3 no 12 (25 %)", 25, "Atlicis vismaz ~9 s"]);
  assert.match(stage.current!, /^Tagad: protokols „Mājas – Viesi”, 31\.05\./);
  assert.deepEqual(runStage({ ...live, step: "writing", current: null }, String), { step: "Solis 3 no 3: ieraksta datubāzē", current: null, percent: null, remaining: null });
});

test("a run that goes on but about which the server knows nothing: no guess where it is", () => {
  assert.deepEqual(states([1, 2], [row(1)], true, null), [[1, "unknown"], [2, "waiting"]]);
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

test("after a restart the page says from when the load can be repeated", () => {
  assert.match(unknownProgressText(Date.UTC(2026, 5, 1, 9, 0)), /atkārtot pēc 01\.06\.2026\.? 13:00\.$/);
});
