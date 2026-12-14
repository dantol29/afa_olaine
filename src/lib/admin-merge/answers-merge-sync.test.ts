import assert from "node:assert/strict";
import { beforeEach, describe, test } from "node:test";

import { and, eq } from "drizzle-orm";

import * as schema from "@/db/schema";
import { mergeMarkOf, removeMergedRecord } from "@/lib/admin-merge/merge-write";
import { rewriteAnswers } from "@/lib/admin-merge/proposals";
import { applyProposal } from "@/lib/sync/proposals/answer";
import { proposalVersion } from "@/lib/sync/proposals/version";
import { START } from "@/lib/sync/run/run-test-support";
import { withWrite } from "@/lib/write/audit-write";
import { BLACK_TEAM_URL, ORANGE_TEAM_URL, PEOPLE } from "../../../test/sync-database";
import type { PageEvent, PageGame } from "../../../test/sync-pages";
import {
  CLUBS, createSyncWorld, dumpData, gameRows, proposalRows, runOnce, runRows, setProtocol, setTeamPage, type SyncWorld,
} from "../../../test/sync-run";
import { TEST_ADMIN_ID } from "../../../test/db";

// An applied "who is it?" answer names a player; the sync puts that player into every later version of the game's
// protocol. Merging that player away must point the answer at the player that stays, or the next replacement of the
// protocol would refer to a player that no longer exists. The snapshot drops such an answer (the question is asked
// again): the control shows that safety net; the merge keeps the admin's answer by rewriting it. The merge here is
// done by hand with the shared pieces (the move with the merge mark, the answers, the removal), on a real
// database file between real runs. The clock is START (2026-06-01, 12:00 in Riga): game 9001 started the day before,
// inside the 48-hour window, so a new protocol version replaces the stored one. Every name is invented.

const HOUR = 60 * 60 * 1000;
const played: PageGame = {
  id: "9001", date: "2026-05-31", time: "10:00", home: CLUBS.black, away: CLUBS.opponent, score: [2, 1], protocol: "/speles/game-9001/",
};
const striker = { name: PEOPLE.striker.name, id: PEOPLE.striker.lffId };
/** Written by the source without a number: the admin answers who it is. */
const unnamed = { name: "Izdomāts Dublis" };
const awayGoal: PageEvent = { side: "away", kind: "goal", minute: 60, player: { name: "Viesis Vārtnieks" } };
const goals: PageEvent[] = [
  { side: "home", kind: "goal", minute: 20, player: unnamed }, { side: "home", kind: "goal", minute: 30, player: striker }, awayGoal,
];
const rosterRow = (person: { name: string; lffId: string; birthdate: string }) => ({ personId: person.lffId, name: person.name, birthDate: person.birthdate });

let world: SyncWorld;
/** The duplicate the admin first named in the answer, and the player it is merged into. */
let duplicate: number;
let kept: number;

beforeEach(async () => {
  world = await createSyncWorld();
  world.harness.clock = START;
  setTeamPage(world, BLACK_TEAM_URL, CLUBS.black, [played], [rosterRow(PEOPLE.striker), rosterRow(PEOPLE.midfielder)]);
  setTeamPage(world, ORANGE_TEAM_URL, CLUBS.orange, [{ id: "9003", date: "2026-06-07", time: "12:00", home: CLUBS.otherOpponent, away: CLUBS.orange, protocol: null }],
    [rosterRow(PEOPLE.orangePlayer)]);
  setProtocol(world, played, goals);
  kept = world.sync.players.midfielder;
  [{ id: duplicate }] = await world.main.insert(schema.players)
    .values({ name: "Dublis Izdomāts", birthdate: "2011-01-01", status: "active", isVisible: false, createdAt: START }).returning();

  await runOnce(world);
  const [question] = (await proposalRows(world.main)).filter((row) => row.status === "open" && row.kind === "unknown_person");
  assert.ok(question, "the run asks who the unnamed scorer is");
  const answer = await applyProposal({ proposalId: question.id, version: proposalVersion(question), choice: { kind: "player", playerId: duplicate } },
    { userId: TEST_ADMIN_ID, db: world.main, afterCommit: () => {}, now: () => world.harness.clock });
  assert.deepEqual(answer, { ok: true });
});

/** The player merge's moves, as the shared pieces give them: every row marked, then the answers, the removal. */
async function mergeDuplicate(options: { rewrite: boolean }) {
  const mark = mergeMarkOf(duplicate);
  await withWrite({ actor: "admin", userId: TEST_ADMIN_ID, afterCommit: () => {} }, async (writer) => {
    for (const event of await writer.tx.select().from(schema.gameEvents).where(eq(schema.gameEvents.playerId, duplicate))) {
      await writer.update(schema.gameEvents, { id: event.id }, { playerId: kept }, { mark });
    }
    for (const alias of await writer.tx.select().from(schema.playerAliases).where(eq(schema.playerAliases.ownerId, duplicate))) {
      await writer.update(schema.playerAliases, { id: alias.id }, { ownerId: kept }, { mark });
    }
    if (options.rewrite) assert.equal(await rewriteAnswers(writer, { table: "players", from: duplicate, to: kept }), 1);
    await removeMergedRecord(writer, "players", duplicate);
  }, world.main);
}

/** The game of 9001 (the dataset has games of its own). */
const playedGame = async () => {
  const [link] = await world.main.select().from(schema.gameSources).where(eq(schema.gameSources.externalId, played.id!));
  return (await gameRows(world.main)).find((game) => game.id === link.gameId)!;
};
const homeGoals = async () => {
  const game = await playedGame();
  return (await world.main.select().from(schema.gameEvents).where(and(eq(schema.gameEvents.gameId, game.id), eq(schema.gameEvents.side, "home"))))
    .map((event) => event.playerId).sort();
};
const blackRun = async () => (await runRows(world.main)).filter((row) => row.sourceId === world.sync.sources.black).at(-1)!;

/** A card added inside the window: a new protocol version that replaces the stored one, with the answer put in again. */
async function newProtocolVersionRun() {
  setProtocol(world, played, [...goals, { side: "away", kind: "yellow", minute: 70, player: { name: "Viesis Vārtnieks" } }]);
  world.harness.clock += HOUR;
  await runOnce(world);
}

describe("an applied answer naming a merged player", () => {
  test("points at the player that stays: the next protocol version is written with it, and a repeat run changes nothing", async () => {
    assert.deepEqual(await homeGoals(), [world.sync.players.striker, duplicate].sort());
    await mergeDuplicate({ rewrite: true });
    const [answer] = (await proposalRows(world.main)).filter((row) => row.kind === "unknown_person");
    assert.equal(JSON.parse(answer.afterJson!).answer.personId, kept);
    assert.deepEqual(await homeGoals(), [world.sync.players.striker, kept].sort(), "moved by the merge");

    await newProtocolVersionRun();
    assert.equal((await blackRun()).status, "success");
    const game = await playedGame();
    assert.equal((await world.main.select().from(schema.gameEvents).where(eq(schema.gameEvents.gameId, game.id))).length, 4,
      "replaced by the sync: the merge's moves did not make the protocol manual");
    assert.deepEqual(await homeGoals(), [world.sync.players.striker, kept].sort());
    assert.deepEqual((await proposalRows(world.main)).filter((row) => row.status === "open"), [], "nothing to ask: no protocol_changed, no question");

    world.harness.clock += HOUR;
    const before = await dumpData(world.main);
    await runOnce(world);
    assert.equal((await blackRun()).status, "success");
    assert.deepEqual(await dumpData(world.main), before);
  });

  test("missed by a merge, the answer naming the removed player is left out: the run succeeds and asks again", async () => {
    await mergeDuplicate({ rewrite: false });
    await newProtocolVersionRun();
    const row = await blackRun();
    assert.deepEqual([row.status, row.errorText], ["success", null]);
    const game = await playedGame();
    const events = await world.main.select().from(schema.gameEvents).where(eq(schema.gameEvents.gameId, game.id));
    assert.equal(events.length, 4, "the new version is written");
    assert.deepEqual(events.filter((event) => event.kind === "goal" && event.side === "home").map((event) => [event.playerId, event.playerName]).sort(),
      [[null, unnamed.name], [world.sync.players.striker, null]].sort(), "the scorer is text again");
    const questions = (await proposalRows(world.main)).filter((proposal) => proposal.kind === "unknown_person");
    assert.deepEqual(questions.map((proposal) => proposal.status), ["applied", "open"], "the same question asked again");
    assert.equal(questions[0].subjectKey, questions[1].subjectKey);
  });
});
