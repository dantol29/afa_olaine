import assert from "node:assert/strict";
import { beforeEach, test } from "node:test";

import { eq } from "drizzle-orm";

import * as schema from "@/db/schema";
import { parseOpponentProtocol } from "@/lib/opponent-protocol";
import type { createMapFetcher } from "@/lib/sync/fetch";
import { loadSourcePreview } from "@/lib/sync/preview/load";
import { START } from "@/lib/sync/run/run-test-support";
import { BLACK_TEAM_URL, CLUBS, PEOPLE } from "../../../test/sync-database";
import type { PageGame, PageReport } from "../../../test/sync-pages";
import {
  auditRows, createSyncWorld, dumpData, proposalRows, protocolUrl, runOnce, runRows, setProtocol, setTeamPage, type SyncWorld,
} from "../../../test/sync-run";

// Old games loaded without the opponent's line-up: the page is read once more for the opponent only.

const played: PageGame = {
  id: "9001", date: "2026-05-31", time: "10:00", home: CLUBS.black, away: CLUBS.opponent, score: [2, 1], protocol: "/speles/game-9001/",
};
const report: PageReport = {
  home: [{ number: 9, name: PEOPLE.striker.name }],
  away: [{ number: 5, name: "Viesis Vārtnieks", goalkeeper: true }],
  homeCoach: "Andris Trenerītis", awayCoach: "Viesu Treneris",
};
const HOUR = 3_600_000;
const LATER = START + 15 * 24 * HOUR;
const PAGE = protocolUrl(played.protocol!);

let world: SyncWorld;

const rows = () => world.main.select().from(schema.opponentProtocols);
const asked = () => (world.harness.deps.fetcher as ReturnType<typeof createMapFetcher>).requests.filter((request) => JSON.stringify(request).includes(played.protocol!)).length;
const runAt = async (time: number) => {
  world.harness.clock = time;
  const before = asked();
  await runOnce(world);
  return asked() - before;
};

/** Black's own connection row of the last run (Orange has no page in this world and always fails). */
const assertQuiet = async () => {
  const last = (await runRows(world.main)).findLast((run) => run.sourceId === world.sync.sources.black)!;
  assert.deepEqual([last.status, last.errorText], ["success", null]);
};

/** A game loaded before the site stored opponents, long enough ago not to be read for our own protocol. */
beforeEach(async () => {
  world = await createSyncWorld();
  world.harness.clock = START;
  setTeamPage(world, BLACK_TEAM_URL, CLUBS.black, [played], [{ personId: PEOPLE.striker.lffId, name: PEOPLE.striker.name, birthDate: PEOPLE.striker.birthdate }]);
  setProtocol(world, played, [{ side: "home", kind: "goal", minute: 10, player: { name: PEOPLE.striker.name, id: PEOPLE.striker.lffId } }], undefined, report);
  await runOnce(world);
  await world.main.delete(schema.opponentProtocols);
});

test("the page is read once for the opponent and nothing of it reaches our data or the connection's row", async () => {
  // The page now says something else about our side too.
  setProtocol(world, played, [], ["Cits Tiesnesis"], { ...report, home: [], homeCoach: "Cits Treneris", away: [{ number: 6, name: "Viesis Jaunais" }] });
  const questions = async () => (await proposalRows(world.main)).map((question) => ({ ...question, lastSeenAt: 0 }));
  const [data, open, journal, letters] = [await dumpData(world.main), await questions(), (await auditRows(world.main)).length, world.harness.sent.length];

  assert.equal(await runAt(LATER), 1);
  const [row] = await rows();
  assert.deepEqual(parseOpponentProtocol(row.data)!.players.map((player) => player.name), ["Viesis Jaunais"]);
  assert.deepEqual(await dumpData(world.main), data);
  assert.deepEqual(await questions(), open);
  assert.equal((await auditRows(world.main)).length, journal);
  assert.equal(world.harness.sent.length, letters);
  await assertQuiet();

  assert.equal(await runAt(LATER + 48 * HOUR), 0, "a stored record is not read again");
});

test("a failed page records the attempt, leaves the run alone and is asked for once a day", async () => {
  const page = world.pages[PAGE];
  const letters = world.harness.sent.length;
  delete world.pages[PAGE];
  assert.equal(await runAt(LATER), 1);
  assert.deepEqual((await rows()).map((row) => [row.data, row.triedAt]), [[null, LATER]]);
  await assertQuiet();
  assert.equal(world.harness.sent.length, letters, "no letter about it");
  world.pages[PAGE] = page;
  assert.equal(await runAt(LATER + 23 * HOUR), 0);
  assert.equal(await runAt(LATER + 24 * HOUR), 1);
  assert.ok(parseOpponentProtocol((await rows())[0].data));
});

test("an empty page that was read is not asked for again", async () => {
  setProtocol(world, played, [], []);
  assert.equal(await runAt(LATER), 1);
  assert.equal(await runAt(LATER + 48 * HOUR), 0);
});

test("a connection the schedule does not read asks for nothing when run by hand", async () => {
  await world.main.update(schema.sources).set({ isScheduled: false }).where(eq(schema.sources.id, world.sync.sources.black));
  world.harness.clock = LATER;
  const before = asked();
  await runOnce(world, { kind: "source", sourceId: world.sync.sources.black });
  assert.equal(asked(), before);
});

test("the check on screen reads no page for the opponent and shows the same with or without one to read", async () => {
  world.harness.clock = LATER;
  const check = async () => {
    const loaded = await loadSourcePreview(world.harness.deps, world.sync.sources.black);
    assert.ok(loaded.state === "ok");
    return [loaded.preview.fingerprint, loaded.preview.counts.protocols];
  };
  const before = asked();
  const candidate = await check();
  assert.equal(asked(), before);
  assert.deepEqual(await rows(), []);
  await runOnce(world);
  assert.equal((await rows()).length, 1);
  assert.deepEqual(await check(), candidate);
});

test("a game of two of our teams is never read for an opponent", async () => {
  const derby: PageGame = { id: "9002", date: "2026-05-30", time: "11:00", home: CLUBS.black, away: CLUBS.orange, score: [1, 0], protocol: "/speles/game-9002/" };
  setTeamPage(world, BLACK_TEAM_URL, CLUBS.black, [played, derby], []);
  setProtocol(world, derby, [{ side: "home", kind: "goal", minute: 5, player: { name: PEOPLE.striker.name, id: PEOPLE.striker.lffId } }]);
  await runOnce(world);
  world.harness.clock = LATER;
  await runOnce(world);
  const requests = (world.harness.deps.fetcher as ReturnType<typeof createMapFetcher>).requests;
  assert.equal(requests.filter((request) => request.includes("game-9002")).length, 1, "only when it was new");
});
