import assert from "node:assert/strict";
import { eq } from "drizzle-orm";
import { beforeEach, describe, test } from "node:test";

import { buildCards, type CardLookups, QUESTION_KINDS } from "@/lib/admin-sync/cards";
import { games, syncProposals } from "@/db/schema";
import { handleCreateAll, handleStartRun } from "@/lib/admin-sync/handlers";
import { OUTCOME_TEXTS } from "@/lib/admin-sync/outcome";
import { applyAnswers, readOpenProposals, rejectProposals } from "@/lib/sync/proposals/answer";
import { START } from "@/lib/sync/run/run-test-support";
import { BLACK_TEAM_URL, ORANGE_TEAM_URL } from "../../../test/sync-database";
import type { PageEvent, PageGame } from "../../../test/sync-pages";
import { CLUBS, createSyncWorld, runOnce, setProtocol, setTeamPage, type SyncWorld } from "../../../test/sync-run";
import { TEST_ADMIN_ID } from "../../../test/db";

// The cards built from questions the real pipeline leaves open (invented names), so the card builder is tested
// against the shapes the sync really stores.

let world: SyncWorld;
const stranger = { name: "Svešie", clubId: "2999" };
const played: PageGame = { id: "9001", date: "2026-05-31", time: "10:00", home: CLUBS.black, away: CLUBS.opponent, score: [2, 1], protocol: "/speles/game-9001/" };
const blackStranger: PageGame = { id: "9030", date: "2026-06-21", time: "10:00", home: CLUBS.black, away: stranger, protocol: null };
const orangeStranger: PageGame = { id: "9031", date: "2026-06-22", time: "10:00", home: CLUBS.orange, away: stranger, protocol: null };
const lookups: CardLookups = {
  connectionNames: { 1: "LFF · Black", 2: "LFF · Orange" }, connectionInfo: { 1: { sportId: 1, championshipId: 1, enabled: true }, 2: { sportId: 1, championshipId: 1, enabled: true } },
  gameLabels: {}, venueNames: {}, personCandidates: {}, sidePlayers: {},
};
const options = () => ({ userId: TEST_ADMIN_ID, db: world.main, afterCommit: () => {}, now: () => world.harness.clock });
const cards = async () => buildCards(await readOpenProposals(world.main), QUESTION_KINDS, lookups);

beforeEach(async () => {
  world = await createSyncWorld();
  world.harness.clock = START;
  setProtocol(world, played, []);
});

describe("an unknown opponent seen by two connections", () => {
  beforeEach(async () => {
    setTeamPage(world, BLACK_TEAM_URL, CLUBS.black, [played, blackStranger]);
    setTeamPage(world, ORANGE_TEAM_URL, CLUBS.orange, [orangeStranger]);
    await runOnce(world);
  });

  test("is one card, answered through the first proposal; one answer is enough", async () => {
    const views = (await readOpenProposals(world.main)).filter((view) => view.kind === "unknown_opponent");
    assert.equal(views.length, 2, "one open proposal per connection");
    const all = (await cards()).filter((card) => card.kind === "unknown_opponent");
    assert.equal(all.length, 1);
    assert.deepEqual([all[0].proposalId, all[0].duplicates, all[0].input.type], [views[0].id, [{ proposalId: views[1].id, version: views[1].version }], "opponent"]);
    assert.equal(all[0].becomes, "Svešie");
    assert.deepEqual(all[0].connections, ["LFF · Black", "LFF · Orange"]);

    const result = await applyAnswers({ answers: { [views[0].id]: { kind: "newOpponent" } }, versions: { [views[0].id]: all[0].version } }, options());
    assert.deepEqual(result, { ok: { applied: 1 } });
  });

  const openOpponents = async () => (await readOpenProposals(world.main)).filter((view) => view.kind === "unknown_opponent");
  const statusOf = async (id: number) => (await world.main.select().from(syncProposals).where(eq(syncProposals.id, id)))[0].status;

  test("one answer settles the other connection's question in the same transaction: it closes as outdated and does not come back", async () => {
    const views = await openOpponents();
    assert.deepEqual(await applyAnswers({ answers: { [views[0].id]: { kind: "newOpponent" } }, versions: { [views[0].id]: views[0].version } }, options()), { ok: { applied: 1 } });
    assert.equal(await statusOf(views[0].id), "applied");
    assert.equal(await statusOf(views[1].id), "outdated");
    assert.equal((await cards()).filter((card) => card.kind === "unknown_opponent").length, 0);
    await runOnce(world);
    assert.equal((await openOpponents()).length, 0, "a repeated run does not ask again");
  });

  test("«Noraidīt» of the card rejects every member, each with its own version", async () => {
    const views = await openOpponents();
    const items = views.map((view) => ({ proposalId: view.id, version: view.version }));
    assert.deepEqual(await rejectProposals({ items }, options()), { ok: { applied: 2 } });
    assert.deepEqual(await Promise.all(views.map((view) => statusOf(view.id))), ["rejected", "rejected"]);
    assert.equal((await cards()).filter((card) => card.kind === "unknown_opponent").length, 0);
  });

  test("a stale member refuses the whole rejection and nothing is rejected", async () => {
    const views = await openOpponents();
    const items = [{ proposalId: views[0].id, version: views[0].version }, { proposalId: views[1].id, version: "old" }];
    const result = await rejectProposals({ items }, options());
    assert.ok("stale" in result);
    assert.deepEqual(await Promise.all(views.map((view) => statusOf(view.id))), ["open", "open"]);
  });

  test("«Izveidot visus jaunos» creates the name once and settles the other connection's copy; the games appear on the next run", async () => {
    const views = await openOpponents();
    const env = { userId: TEST_ADMIN_ID, db: world.main, now: () => world.harness.clock, afterCommit: () => {}, createDeps: () => world.harness.deps };
    const outcome = await handleCreateAll({ items: views.map((view) => ({ proposalId: view.id, version: view.version })) }, env);
    assert.deepEqual([outcome.ok, outcome.message], [true, OUTCOME_TEXTS.createdAll(1)]);
    assert.deepEqual(await Promise.all(views.map((view) => statusOf(view.id))), ["applied", "outdated"]);
    const gamesBefore = await world.main.select().from(games);
    let later: (() => Promise<void>) | undefined;
    const started = await handleStartRun({ ...env, schedule: (callback) => { later = callback; } });
    await later?.();
    assert.equal(started.ok, true, started.message);
    const gamesAfter = await world.main.select().from(games);
    assert.equal(gamesAfter.length, gamesBefore.length + 2, "the Black and the Orange game against the new opponent are written");
  });
});

describe("questions of one game", () => {
  test("a scorer nobody knows: a person card with the candidates the question carries; a missed penalty without a side: a side card", async () => {
    const goal: PageEvent = { side: "home", kind: "goal", minute: 10, player: { name: "Pēteris Kalniņš" } };
    const missed: PageEvent = { side: "home", kind: "missedPenalty", minute: 77, player: { name: "Bez Puses" } };
    setTeamPage(world, BLACK_TEAM_URL, CLUBS.black, [played]);
    setTeamPage(world, ORANGE_TEAM_URL, CLUBS.orange, []);
    setProtocol(world, played, [goal, missed]);
    await runOnce(world);
    const found = await cards();
    const person = found.find((card) => card.kind === "unknown_person")!;
    assert.equal(person.input.type, "person");
    assert.ok(person.input.type === "person" && !person.input.staff && person.input.name === "Pēteris Kalniņš");
    const side = found.find((card) => card.kind === "side_unknown")!;
    assert.equal(side.input.type, "side");
    assert.ok(side.gameId !== null);
    assert.ok(found.every((card) => card.kind !== "unknown_person" || card.proposalId !== side.proposalId));
  });
});
