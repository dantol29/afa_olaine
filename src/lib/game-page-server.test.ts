import assert from "node:assert/strict";
import { before, test } from "node:test";

import { eq } from "drizzle-orm";

import * as schema from "@/db/schema";
import { loadGamePage } from "@/lib/game-page-server";
import { serializeOpponentProtocol, type OpponentProtocolData } from "@/lib/opponent-protocol";

import { type Dataset, insertDataset } from "../../test/dataset";
import { applySchema, db } from "../../test/db";

let data: Dataset;
let linkId: number;
const stored = (over: Partial<OpponentProtocolData> = {}): OpponentProtocolData => ({
  version: 1, opponentId: data.opponents.paraugciems, externalId: "55", url: "https://lff.lv/speles/x-55/",
  players: [{ name: "Viesis Viens", personId: null, number: 4, isStarter: true, isCaptain: true, isGoalkeeper: false, order: 0 }],
  coaches: [{ name: "Viesu Treneris", role: "Galvenais treneris", order: 0 }], ...over,
});
const show = async (copy: OpponentProtocolData) => {
  await db.delete(schema.opponentProtocols);
  await db.insert(schema.opponentProtocols).values({ gameSourceId: linkId, data: serializeOpponentProtocol(copy), triedAt: 1, readAt: 1, createdAt: 1 });
  return loadGamePage(data.games.homeWin);
};

before(async () => {
  await applySchema();
  data = await insertDataset(db);
  const [source] = await db.insert(schema.sources).values({ type: "lff", entryId: data.entries.first, createdAt: 1 }).returning();
  const [link] = await db.insert(schema.gameSources).values({
    gameId: data.games.homeWin, sourceId: source.id, externalId: "55", url: "https://lff.lv/speles/x-55/", lastSeenAt: 1, createdAt: 1,
  }).returning();
  linkId = link.id;
});

test("the opponent's column comes from the stored copy of the source's page", async () => {
  const page = (await show(stored()))!;
  assert.deepEqual(page.lineups.away.map((player) => [player.playerId, player.number, player.name]), [[null, 4, "Viesis Viens"]]);
  assert.deepEqual(page.staff.away, [{ name: "Viesu Treneris", role: "Galvenais treneris" }]);
});

test("a copy of another opponent or another page address is not shown", async () => {
  for (const copy of [stored({ opponentId: data.opponents.paraugciems + 1000 }), stored({ url: "https://lff.lv/speles/y-56/" })]) {
    const page = (await show(copy))!;
    assert.deepEqual([page.lineups.away, page.staff.away], [[], []]);
  }
});

test("our side is the same with and without a copy, and of two sources the one naming the scorer is shown", async () => {
  await db.delete(schema.opponentProtocols);
  const without = (await loadGamePage(data.games.homeWin))!;
  const withCopy = (await show(stored()))!;
  assert.deepEqual([withCopy.lineups.home, withCopy.staff.home], [without.lineups.home, without.staff.home]);

  await db.insert(schema.gameEvents).values({ gameId: data.games.homeWin, kind: "goal", side: "away", playerName: "Otrs Viesis", createdAt: 1 });
  const [source] = await db.insert(schema.sources).values({ type: "lff", entryId: data.entries.first, createdAt: 1 }).returning();
  const [link] = await db.insert(schema.gameSources).values({
    gameId: data.games.homeWin, sourceId: source.id, externalId: "77", url: "https://lff.lv/speles/x-77/", lastSeenAt: 1, createdAt: 1,
  }).returning();
  const second = stored({ externalId: "77", url: "https://lff.lv/speles/x-77/", players: [{ ...stored().players[0], name: "Otrs Viesis" }] });
  await db.insert(schema.opponentProtocols).values({ gameSourceId: link.id, data: serializeOpponentProtocol(second), triedAt: 1, readAt: 1, createdAt: 1 });
  assert.deepEqual((await loadGamePage(data.games.homeWin))!.lineups.away.map((player) => player.name), ["Otrs Viesis"]);
});

test("our people shown on the site lead to their profiles; hidden ones and the opponent's do not", async () => {
  await db.delete(schema.opponentProtocols);
  const [shown, hidden] = await db.insert(schema.players).values([
    { name: "Redzamais Piemērs", birthdate: "2012-01-01", isVisible: true, status: "active", createdAt: 1 }, { name: "Slēptais Piemērs", birthdate: "2012-01-02", isVisible: false, status: "active", createdAt: 1 },
  ]).returning();
  const [coach] = await db.insert(schema.staff).values({ name: "Treneris Piemērs", isVisible: true, status: "active", createdAt: 1 }).returning();
  const gameId = data.games.homeWin;
  await db.insert(schema.gameLineups).values([
    { gameId, side: "home", playerId: shown.id, createdAt: 1 }, { gameId, side: "home", playerId: hidden.id, createdAt: 1 },
  ]);
  await db.insert(schema.gameStaff).values({ gameId, side: "home", staffId: coach.id, createdAt: 1 });
  const page = (await loadGamePage(gameId))!;
  assert.equal(page.playerHrefs[shown.id], `/speletaji/${shown.id}`);
  assert.equal(page.playerHrefs[hidden.id], undefined);
  assert.equal(page.staff.home.find((row) => row.name === coach.name)?.href, `/vadiba/${coach.id}`);
  // Named only in the game's course, not in the lineup: a scorer and an assister.
  await db.delete(schema.gameLineups).where(eq(schema.gameLineups.gameId, gameId));
  await db.insert(schema.gameEvents).values({ gameId, kind: "goal", side: "home", playerId: shown.id, secondPlayerId: hidden.id, createdAt: 1 });
  const flowOnly = (await loadGamePage(gameId))!;
  assert.deepEqual([flowOnly.playerHrefs[shown.id], flowOnly.playerHrefs[hidden.id]], [`/speletaji/${shown.id}`, undefined]);
  await db.update(schema.staff).set({ isVisible: false }).where(eq(schema.staff.id, coach.id));
  assert.equal((await loadGamePage(gameId))!.staff.home.find((row) => row.name === coach.name)?.href, undefined);
  assert.equal((await show(stored()))!.staff.away[0].href, undefined);
});

test("a coach the source left as a dash is not shown", async () => {
  const page = (await show(stored({ coaches: [{ name: "-", role: "Galvenais treneris", order: 0 }] })))!;
  assert.deepEqual(page.staff.away, []);
  assert.equal(page.lineups.away.length, 1);
});
