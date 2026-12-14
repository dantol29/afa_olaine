import assert from "node:assert/strict";
import { beforeEach, describe, test } from "node:test";

import { eq } from "drizzle-orm";

import { sources } from "@/db/schema";

import { handleApply, handleCreateAll, handleRejectGroup, handleSaveAnswers, handleStartRun, type HandlerEnv } from "@/lib/admin-sync/handlers";
import { INPUT_TEXTS } from "@/lib/admin-input/sync-answers";
import { OUTCOME_TEXTS } from "@/lib/admin-sync/outcome";
import { readOpenProposals } from "@/lib/sync/proposals/answer";
import { START } from "@/lib/sync/run/run-test-support";
import { BLACK_TEAM_URL, ORANGE_TEAM_URL } from "../../../test/sync-database";
import type { PageGame } from "../../../test/sync-pages";
import { CLUBS, createSyncWorld, runRows, setTeamPage, type SyncWorld } from "../../../test/sync-run";
import { TEST_ADMIN_ID } from "../../../test/db";

// The thin layer under the Server Actions: parse, call the sync with fake dependencies, turn into a message.

let world: SyncWorld;
let resets: number;
let scheduled: (() => Promise<void>)[];
let env: HandlerEnv;
const stranger: PageGame = { id: "9030", date: "2026-06-21", time: "10:00", home: CLUBS.black, away: { name: "Svešie", clubId: "2999" }, protocol: null };

beforeEach(async () => {
  world = await createSyncWorld();
  world.harness.clock = START;
  resets = 0;
  scheduled = [];
  setTeamPage(world, BLACK_TEAM_URL, CLUBS.black, [stranger]);
  setTeamPage(world, ORANGE_TEAM_URL, CLUBS.orange, []);
  env = { userId: TEST_ADMIN_ID, db: world.main, now: () => world.harness.clock, afterCommit: () => { resets += 1; }, createDeps: () => world.harness.deps, schedule: (callback) => { scheduled.push(callback); } };
});

describe("starting a run", () => {
  test("a run starts, answers at once, and does its work after; a second start while it runs is refused", async () => {
    const started = await handleStartRun(env);
    assert.deepEqual([started.ok, started.message], [true, OUTCOME_TEXTS.started]);
    const second = await handleStartRun(env);
    assert.equal(second.ok, false);
    assert.match(second.message, /Ielāde jau notiek/);
    await scheduled[0]();
    assert.equal((await readOpenProposals(world.main)).some((view) => view.kind === "unknown_opponent"), true);
  });

  test("the answer names the run and the connections it reads: the automatic ones only", async () => {
    await world.main.update(sources).set({ isScheduled: false }).where(eq(sources.id, world.sync.sources.black));
    const started = await handleStartRun(env);
    assert.deepEqual([started.ok, typeof started.runId, started.sourceIds], [true, "number", [world.sync.sources.orange]]);
    await scheduled[0]();
    assert.deepEqual((await runRows(world.main)).map((row) => row.sourceId), [null, world.sync.sources.orange]);
  });
});

describe("answers", () => {
  beforeEach(async () => {
    await handleStartRun(env);
    await scheduled[0]();
  });
  const opponent = async () => (await readOpenProposals(world.main)).find((view) => view.kind === "unknown_opponent")!;

  test("bad input is refused with the text of the parser and nothing is written", async () => {
    assert.deepEqual(await handleApply({ proposalId: "x" }, env), { ok: false, message: INPUT_TEXTS.invalid });
    assert.equal((await handleSaveAnswers({ items: [] }, env)).ok, false);
    assert.equal((await handleRejectGroup({ items: [] }, env)).message, INPUT_TEXTS.invalid);
    assert.equal(resets, 0);
  });

  test("an old version is «novecojis»: the outcome names the proposal and the cache is not reset", async () => {
    const view = await opponent();
    const outcome = await handleRejectGroup({ items: [{ proposalId: view.id, version: "old" }] }, env);
    assert.deepEqual([outcome.ok, outcome.stale, outcome.staleIds], [false, true, [view.id]]);
    assert.equal(resets, 0);
  });

  test("«Piemērot» with a draft creates the opponent and resets the pages once", async () => {
    const view = await opponent();
    const outcome = await handleApply({ proposalId: view.id, version: view.version, draft: { kind: "newOpponent" } }, env);
    assert.equal(outcome.ok, true, outcome.message);
    assert.equal(resets, 1);
  });

  test("«Izveidot visus jaunos» with nothing to create says so", async () => {
    const outcome = await handleCreateAll({ items: [] }, env);
    assert.equal(outcome.ok, false);
  });
});
