import assert from "node:assert/strict";
import { beforeEach, test } from "node:test";

import { eq } from "drizzle-orm";

import * as schema from "@/db/schema";
import { parseOpponentProtocol, usableOpponentProtocol } from "@/lib/opponent-protocol";
import { START } from "@/lib/sync/run/run-test-support";
import { withWrite } from "@/lib/write/audit-write";
import { TEST_ADMIN_ID } from "../../../test/db";
import { BLACK_TEAM_URL, CLUBS, PEOPLE } from "../../../test/sync-database";
import type { PageGame, PageReport } from "../../../test/sync-pages";
import {
  auditRows, createSyncWorld, dumpData, proposalRows, protocolUrl, runOnce, setProtocol, setTeamPage, type SyncWorld,
} from "../../../test/sync-run";

// The opponents' line-ups stored by an ordinary run, on invented LFF pages.

const played: PageGame = {
  id: "9001", date: "2026-05-31", time: "10:00", home: CLUBS.black, away: CLUBS.opponent, score: [2, 1], protocol: "/speles/game-9001/",
};
const report: PageReport = {
  home: [{ number: 9, name: PEOPLE.striker.name }],
  away: [{ number: 5, name: "Viesis Vārtnieks", goalkeeper: true }],
  homeCoach: "Andris Trenerītis", awayCoach: "Viesu Treneris",
};
const HOUR = 3_600_000;

let world: SyncWorld;

const show = (next: PageReport) => setProtocol(world, played, [], undefined, next);
const rows = () => world.main.select().from(schema.opponentProtocols);

beforeEach(async () => {
  world = await createSyncWorld();
  world.harness.clock = START;
  setTeamPage(world, BLACK_TEAM_URL, CLUBS.black, [played], [{ personId: PEOPLE.striker.lffId, name: PEOPLE.striker.name, birthDate: PEOPLE.striker.birthdate }]);
  show(report);
});

test("a run stores the opponent's half for the game it has just created", async () => {
  await runOnce(world);
  const [row] = await rows();
  const data = parseOpponentProtocol(row.data)!;
  assert.equal((await rows()).length, 1);
  assert.equal(data.opponentId, world.sync.opponents.main);
  assert.deepEqual(data.players.map((player) => player.name), ["Viesis Vārtnieks"]);
  assert.deepEqual(data.coaches.map((coach) => coach.name), ["Viesu Treneris"]);
  assert.deepEqual([row.triedAt, row.readAt], [START, START]);
});

test("an unchanged page writes nothing, a failed one only the attempt, a changed half only its record", async () => {
  await runOnce(world);
  const [first] = await rows();

  world.harness.clock = START + HOUR;
  await runOnce(world);
  assert.deepEqual(await rows(), [first]);

  // Open questions are confirmed by every run, so only their time may move.
  const asked = async () => (await proposalRows(world.main)).map((question) => ({ ...question, lastSeenAt: 0 }));
  const [before, questions, journal] = [await dumpData(world.main), await asked(), (await auditRows(world.main)).length];
  world.harness.clock = START + 2 * HOUR;
  show({ ...report, away: [{ number: 6, name: "Viesis Jaunais" }] });
  await runOnce(world);
  const [changed] = await rows();
  assert.deepEqual(parseOpponentProtocol(changed.data)!.players.map((player) => player.name), ["Viesis Jaunais"]);
  assert.equal(changed.readAt, START + 2 * HOUR);
  assert.deepEqual(await dumpData(world.main), before, "our data is untouched");
  assert.deepEqual(await asked(), questions, "no new questions");
  assert.equal((await auditRows(world.main)).length, journal, "no journal rows");

  delete world.pages[protocolUrl(played.protocol!)];
  world.harness.clock = START + 3 * HOUR;
  await runOnce(world);
  assert.deepEqual(await rows(), [{ ...changed, triedAt: START + 3 * HOUR }]);
});

test("a page showing another team than the game's opponent leaves the stored line-up", async () => {
  await runOnce(world);
  const [row] = await rows();
  await withWrite({ actor: "admin", userId: TEST_ADMIN_ID, afterCommit: () => {} }, async (writer) => {
    const [link] = await writer.tx.select().from(schema.gameSources).where(eq(schema.gameSources.id, row.gameSourceId));
    await writer.update(schema.games, { id: link.gameId }, { awayOpponentId: world.sync.opponents.other });
  }, world.main);
  world.harness.clock = START + HOUR;
  show({ ...report, away: [{ number: 6, name: "Viesis Jaunais" }] });
  await runOnce(world);
  assert.deepEqual((await rows()).map((kept) => [kept.data, kept.readAt]), [[row.data, row.readAt]]);
});

test("a second connection of the team keeps its own record; a game of two of our teams has none", async () => {
  const derby: PageGame = { id: "9002", date: "2026-06-06", time: "11:00", home: CLUBS.black, away: CLUBS.orange, protocol: "/speles/game-9002/" };
  const [second] = await world.main.insert(schema.sources).values({
    type: "lff", entryId: world.sync.entries.black, isEnabled: true, isScheduled: true, createdAt: START,
  }).returning();
  await world.main.insert(schema.sourceLinks).values({ sourceId: second.id, name: "team", url: BLACK_TEAM_URL, createdAt: START });
  setTeamPage(world, BLACK_TEAM_URL, CLUBS.black, [played, derby], []);
  setProtocol(world, derby, [], []);
  await runOnce(world);
  await runOnce(world);

  const links = await world.main.select().from(schema.gameSources);
  const stored = (await rows()).map((row) => links.find((link) => link.id === row.gameSourceId)!);
  assert.deepEqual(stored.map((link) => [link.sourceId, link.externalId]).sort(), [[world.sync.sources.black, "9001"], [second.id, "9001"]].sort());
  assert.ok(links.some((link) => link.externalId === "9002"), "the derby is stored, without opponent records");
});

test("swapping the game's sides keeps them usable", async () => {
  await runOnce(world);
  const [row] = await rows();
  const [link] = await world.main.select().from(schema.gameSources).where(eq(schema.gameSources.id, row.gameSourceId));
  const [game] = await world.main.select().from(schema.games).where(eq(schema.games.id, link.gameId));
  await withWrite({ actor: "admin", userId: TEST_ADMIN_ID, afterCommit: () => {} }, (writer) => writer.update(schema.games, { id: game.id }, {
    homeEntryId: null, homeOpponentId: game.awayOpponentId, awayEntryId: game.homeEntryId, awayOpponentId: null,
  }), world.main);
  const [swapped] = await world.main.select().from(schema.games).where(eq(schema.games.id, game.id));
  assert.ok(usableOpponentProtocol(row, { opponentId: swapped.homeOpponentId, externalId: link.externalId, url: link.url }));
  world.harness.clock = START + HOUR;
  await runOnce(world);
  assert.equal((await rows())[0].data, row.data, "the next read keeps it");
});
