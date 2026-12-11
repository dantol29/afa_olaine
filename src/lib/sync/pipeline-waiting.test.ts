import assert from "node:assert/strict";
import { beforeEach, test } from "node:test";

import { eq } from "drizzle-orm";

import * as schema from "@/db/schema";
import { loadWaitingGames } from "@/lib/admin-sync-data";
import { handleLoadWaiting, NOTHING_WAITS_TEXT } from "@/lib/admin-sync/handlers";
import { applyProposal, rejectProposal } from "@/lib/sync/proposals/answer";
import { proposalVersion } from "@/lib/sync/proposals/version";
import { readProgress } from "@/lib/sync/run/live-progress";
import { START } from "@/lib/sync/run/run-test-support";
import { BLACK_TEAM_URL, CLUBS } from "../../../test/sync-database";
import type { PageGame } from "../../../test/sync-pages";
import { createSyncWorld, gameRows, proposalRows, runOnce, setProtocol, setTeamPage, type SyncWorld } from "../../../test/sync-run";
import { TEST_ADMIN_ID } from "../../../test/db";

const HOUR = 60 * 60 * 1000;
const strange = (id: string, date: string, name: string, clubId: string): PageGame =>
  ({ id, date, time: "10:00", home: CLUBS.black, away: { name, clubId }, protocol: null });
const first = strange("9030", "2026-06-21", "Svešie", "2999");
const second = strange("9031", "2026-06-28", "Citi Svešie", "2998");

let world: SyncWorld;
const black = () => ({ kind: "source" as const, sourceId: world.sync.sources.black });
const options = () => ({ userId: TEST_ADMIN_ID, db: world.main, afterCommit: () => {}, now: () => world.harness.clock });
const open = async () => (await proposalRows(world.main)).filter((row) => row.status === "open" && row.kind === "unknown_opponent");
const input = (row: Parameters<typeof proposalVersion>[0] & { id: number }) => ({ proposalId: row.id, version: proposalVersion(row) });

beforeEach(async () => {
  world = await createSyncWorld();
  world.harness.clock = START;
  setTeamPage(world, BLACK_TEAM_URL, CLUBS.black, [first, second]);
});

/** «Ielādēt spēles» as the server runs it. */
async function loadWaiting() {
  let later: (() => Promise<void>) | undefined;
  const outcome = await handleLoadWaiting({ ...options(), createDeps: () => world.harness.deps, schedule: (callback) => { later = callback; } });
  await later?.();
  return outcome;
}

test("games wait for a load only once their question is answered, and only until a load reads the connection", async () => {
  await runOnce(world, black());
  assert.equal(await loadWaitingGames(world.main), null, "nothing is answered yet");
  assert.deepEqual(await loadWaiting(), { ok: false, stale: true, message: NOTHING_WAITS_TEXT });

  world.harness.clock += HOUR;
  const [answered, left] = await open();
  assert.deepEqual(await applyProposal({ ...input(answered), choice: { kind: "newOpponent" } }, options()), { ok: true });
  const sourceId = world.sync.sources.black;
  assert.deepEqual(await loadWaitingGames(world.main), { sourceIds: [sourceId], games: 1, more: false, openQuestions: 1 });

  assert.deepEqual(await rejectProposal(input(left), options()), { ok: true });
  assert.deepEqual(await loadWaitingGames(world.main), { sourceIds: [sourceId], games: 1, more: false, openQuestions: 0 }, "a rejected one holds nothing up");

  world.harness.clock += HOUR;
  const outcome = await loadWaiting();
  assert.ok(outcome.ok, outcome.message);
  assert.deepEqual(outcome.sourceIds, [sourceId]);
  const made = (await gameRows(world.main)).filter((row) => row.date === first.date || row.date === second.date);
  assert.equal(made.length, 1, "the answered opponent's game, not the rejected one's");
  assert.equal(await loadWaitingGames(world.main), null);
  assert.equal(world.harness.sent.length, 0, "a run by hand sends no letter");
});

test("a connection that is turned off does not wait", async () => {
  await runOnce(world, black());
  world.harness.clock += HOUR;
  await applyProposal({ ...input((await open())[0]), choice: { kind: "newOpponent" } }, options());
  await world.main.update(schema.sources).set({ isEnabled: false }).where(eq(schema.sources.id, world.sync.sources.black));
  assert.equal(await loadWaitingGames(world.main), null);
});

test("a run tells its page what it reads and writes the request log as it goes", async () => {
  const games: PageGame[] = Array.from({ length: 7 }, (_, index) => ({
    id: `91${index}`, date: `2026-05-${20 + index}`, time: "10:00", home: CLUBS.black, away: CLUBS.opponent, score: [1, 0], protocol: `/speles/game-91${index}/`,
  }));
  setTeamPage(world, BLACK_TEAM_URL, CLUBS.black, games);
  for (const game of games) setProtocol(world, game, []);
  const pages = world.harness.deps.fetcher;
  const seen: { runId: number; step: string; read: number; of: number; logged: number }[] = [];
  world.harness.deps.fetcher = async (request) => {
    const [run] = await world.other.select().from(schema.syncRuns).orderBy(schema.syncRuns.id).limit(1);
    const progress = readProgress(run.id)!;
    const logged = (await world.other.select().from(schema.syncRequests)).length;
    seen.push({ runId: run.id, step: progress.step, read: progress.sources[0].protocolsRead, of: progress.sources[0].protocols, logged });
    const response = await pages(request);
    return response.ok ? { ...response, durationMs: 0 } : response;
  };
  await runOnce(world, black());
  const protocols = seen.filter((item) => item.step === "protocols");
  assert.equal(seen[0].step, "lists");
  assert.deepEqual(protocols.map((item) => [item.read, item.of]), games.map((_, index) => [index, games.length]), "the whole is known before the first page");
  assert.ok(protocols[6].logged > protocols[0].logged, "rows are in the log before the connection is done");
  assert.equal(readProgress(seen[0].runId), null, "forgotten once the run is over");
});
