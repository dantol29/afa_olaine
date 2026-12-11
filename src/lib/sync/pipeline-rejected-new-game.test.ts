import assert from "node:assert/strict";
import { beforeEach, describe, test } from "node:test";

import * as schema from "@/db/schema";
import { buildCards, QUESTION_KINDS } from "@/lib/admin-sync/cards";
import { rejectProposal, reopenProposal, viewOf } from "@/lib/sync/proposals/answer";
import { START } from "@/lib/sync/run/run-test-support";
import { BLACK_TEAM_URL, CLUBS, ORANGE_TEAM_URL } from "../../../test/sync-database";
import type { PageGame } from "../../../test/sync-pages";
import { createSyncWorld, gameRows, proposalRows, runOnce, setTeamPage, type SyncWorld } from "../../../test/sync-run";
import { TEST_ADMIN_ID } from "../../../test/db";

// What «Noraidīt» of a question a new game waits for really means: the game is not created for as long as the source
// says the same, and nothing is added by hand that answers the question.

const stranger = { name: "FK Svešinieks", clubId: "88001" };
const game: PageGame = { id: "9101", date: "2026-06-13", time: "11:00", home: CLUBS.black, away: stranger };

let world: SyncWorld;
/** The invented data has games of its own; only what a run adds counts. */
let gamesBefore: number;
const created = async () => (await gameRows(world.main)).length - gamesBefore;

async function run(games: PageGame[]) {
  setTeamPage(world, BLACK_TEAM_URL, CLUBS.black, games);
  // The next run starts later than the answer, so only the rejection itself can keep a question from returning.
  world.harness.clock += 60_000;
  await runOnce(world);
}

// The invented team page has no roster, so "missing from the roster" questions are left aside.
const open = async () => (await proposalRows(world.main)).filter((row) => row.status === "open" && row.kind !== "roster_missing").map((row) => row.kind);

async function reject(kind: string) {
  const row = (await proposalRows(world.main)).find((candidate) => candidate.kind === kind && candidate.status === "open");
  assert.ok(row, `an open ${kind}`);
  const result = await rejectProposal({ proposalId: row.id, version: viewOf(row).version }, { userId: TEST_ADMIN_ID, db: world.main, afterCommit: () => {}, now: () => world.harness.clock });
  assert.deepEqual(result, { ok: true });
}

const answerOptions = () => ({ userId: TEST_ADMIN_ID, db: world.main, afterCommit: () => {}, now: () => world.harness.clock });
const rows = async (kind: string) => (await proposalRows(world.main)).filter((row) => row.kind === kind);

/** The cards of the questions screen, as far as the «Noraidīt» window needs them. */
async function cards() {
  const views = (await proposalRows(world.main)).map(viewOf);
  return buildCards(views, QUESTION_KINDS, {
    connectionNames: {}, connectionInfo: {}, gameLabels: {}, venueNames: {}, personCandidates: {}, sidePlayers: {},
  });
}
const notCreated = async (kind: string) => (await cards()).find((card) => card.kind === kind)?.notCreated;

beforeEach(async () => {
  world = await createSyncWorld();
  world.harness.clock = START;
  setTeamPage(world, ORANGE_TEAM_URL, CLUBS.orange, []);
  gamesBefore = (await gameRows(world.main)).length;
});

describe("rejecting a question a new game waits for", () => {
  test("unknown opponent: no game and no new question while the source says the same", async () => {
    await run([game]);
    assert.deepEqual(await open(), ["unknown_opponent"]);
    await reject("unknown_opponent");
    await run([game]);
    await run([game]);
    assert.deepEqual(await open(), []);
    assert.equal(await created(), 0);
  });

  test("unknown opponent added by hand afterwards: the game is created", async () => {
    await run([game]);
    await reject("unknown_opponent");
    const [sport] = await world.main.select().from(schema.sports);
    await world.main.insert(schema.opponents).values({ sportId: sport.id, name: stranger.name, createdAt: 0 });
    await world.main.insert(schema.venues).values({ name: "Parauga laukums 2", createdAt: 0 });
    await run([{ ...game, venue: "Parauga laukums 2" }]);
    assert.equal(await created(), 1);
  });

  test("no time: not created while there is none; a time in the source creates it", async () => {
    const known: PageGame = { ...game, away: CLUBS.opponent, time: null };
    await run([known]);
    assert.deepEqual(await open(), ["no_time"]);
    await reject("no_time");
    await run([known]);
    assert.deepEqual(await open(), []);
    assert.equal(await created(), 0);
    await run([{ ...known, time: "12:00" }]);
    assert.equal(await created(), 1);
  });

  test("no time: a change of anything else the source says asks again", async () => {
    const known: PageGame = { ...game, away: CLUBS.opponent, time: null };
    await run([known]);
    await reject("no_time");
    await run([{ ...known, score: [1, 0] }]);
    assert.deepEqual(await open(), ["no_time"]);
  });
});

describe("the games the «Noraidīt» window names", () => {
  const second: PageGame = { id: "9102", date: "2026-06-20", time: "13:00", home: stranger, away: CLUBS.black };

  test("every new game waiting for an unknown opponent", async () => {
    await run([game, second]);
    assert.deepEqual(await notCreated("unknown_opponent"), { games: [
      "13.06.2026 11:00, AFA Parauga Black – FK Svešinieks", "20.06.2026 13:00, FK Svešinieks – AFA Parauga Black",
    ] });
  });

  test("the game of a question about itself; for an unknown venue the new games there", async () => {
    await run([{ ...game, away: CLUBS.opponent, time: null }, { ...second, home: CLUBS.opponent, venue: "Nezināms laukums" }]);
    assert.deepEqual(await notCreated("no_time"), { games: ["13.06.2026 --:--, AFA Parauga Black – " + CLUBS.opponent.name] });
    assert.deepEqual(await notCreated("unknown_venue"), { games: ["20.06.2026 13:00, " + CLUBS.opponent.name + " – AFA Parauga Black"] });
  });

  test("a changed list does not bring a rejected question back", async () => {
    await run([game]);
    await reject("unknown_opponent");
    await run([game, second]);
    assert.deepEqual(await open(), []);
    assert.equal(await created(), 0);
  });
});

describe("«Atvērt no jauna»", () => {
  const reopen = async () => {
    const [row] = await rows("unknown_opponent");
    return reopenProposal({ proposalId: row.id, version: viewOf(row).version }, answerOptions());
  };

  test("the rejected question is open again and the next run keeps the one row", async () => {
    await run([game]);
    await reject("unknown_opponent");
    assert.deepEqual(await reopen(), { ok: true });
    assert.deepEqual(await open(), ["unknown_opponent"]);
    await run([game]);
    assert.equal((await rows("unknown_opponent")).length, 1);
    assert.deepEqual(await open(), ["unknown_opponent"]);
  });

  test("an open question is not reopened; a stale version writes nothing", async () => {
    await run([game]);
    const result = await reopen();
    assert.ok("stale" in result);
    await reject("unknown_opponent");
    const [row] = await rows("unknown_opponent");
    assert.ok("stale" in await reopenProposal({ proposalId: row.id, version: "old" }, answerOptions()));
    assert.deepEqual(await open(), []);
  });

  test("a turned-off connection's question stays closed", async () => {
    await run([game]);
    await reject("unknown_opponent");
    await world.main.update(schema.sources).set({ isEnabled: false });
    assert.deepEqual(await reopen(), { refused: "disabled" });
    assert.deepEqual(await open(), []);
  });
});
