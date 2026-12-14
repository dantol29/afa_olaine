import assert from "node:assert/strict";
import { beforeEach, describe, test } from "node:test";

import { eq } from "drizzle-orm";

import * as schema from "@/db/schema";
import { buildCards, QUESTION_KINDS } from "@/lib/admin-sync/cards";
import { handleApply, handleRejectGroup, handleSaveAnswers } from "@/lib/admin-sync/handlers";
import { OUTCOME_TEXTS } from "@/lib/admin-sync/outcome";
import { applyAnswers, applyProposal, type Choice, readOpenProposals, rejectProposal, reopenProposal } from "@/lib/sync/proposals/answer";
import { proposalVersion } from "@/lib/sync/proposals/version";
import { START } from "@/lib/sync/run/run-test-support";
import { BLACK_TEAM_URL, CLUBS, PEOPLE } from "../../../test/sync-database";
import type { PageGame, PageReport } from "../../../test/sync-pages";
import { createSyncWorld, dumpData, proposalRows, runOnce, setProtocol, setTeamPage, type SyncWorld } from "../../../test/sync-run";
import { TEST_ADMIN_ID } from "../../../test/db";

// One new person on our roster and in the protocols of two games: yesterday's, which the next run reads again and may
// replace by itself, and one three weeks old, whose protocol no later run reads.
const NEW = { name: "Roberts Izdomātais", lffId: "88001", birthdate: "2011-04-04" };
const recent: PageGame = { id: "9001", date: "2026-05-31", time: "10:00", home: CLUBS.black, away: CLUBS.opponent, score: [1, 0], protocol: "/speles/game-9001/" };
const old: PageGame = { id: "9004", date: "2026-05-10", time: "10:00", home: CLUBS.black, away: CLUBS.opponent, score: [1, 0], protocol: "/speles/game-9004/" };
const report: PageReport = { home: [{ number: 7, name: NEW.name }, { number: 9, name: PEOPLE.striker.name }], away: [{ number: 5, name: "Viesis Vārtnieks" }] };
const goal = [{ side: "home" as const, kind: "goal" as const, minute: 10, player: { name: NEW.name, id: NEW.lffId } }];
const HOUR = 60 * 60 * 1000;

let world: SyncWorld;
const black = () => ({ kind: "source" as const, sourceId: world.sync.sources.black });
const rosterRow = (person: { name: string; lffId: string; birthdate: string }) => ({ personId: person.lffId, name: person.name, birthDate: person.birthdate });

function pages(roster = [rosterRow(PEOPLE.striker), rosterRow(PEOPLE.midfielder), rosterRow(NEW)]) {
  setTeamPage(world, BLACK_TEAM_URL, CLUBS.black, [old, recent], roster);
  setProtocol(world, recent, goal, undefined, report);
  setProtocol(world, old, goal, undefined, report);
}

beforeEach(async () => {
  world = await createSyncWorld();
  world.harness.clock = START;
  pages();
});

const options = () => ({ userId: TEST_ADMIN_ID, db: world.main, afterCommit: () => {}, now: () => world.harness.clock });
const handlerEnv = () => ({ ...options(), createDeps: () => { throw new Error("no run here"); } });
const open = async () => (await proposalRows(world.main)).filter((row) => row.status === "open" && row.kind === "unknown_person");
const namesakes = async () => (await world.main.select().from(schema.players)).filter((player) => player.name === NEW.name);
const newPlayer = (birthdate = NEW.birthdate): Choice => ({ kind: "newPlayer", name: NEW.name, birthdate, status: "active", approximateDate: false });
const input = (row: { id: number } & Parameters<typeof proposalVersion>[0]) => ({ proposalId: row.id, version: proposalVersion(row) });
const cards = async () => buildCards(await readOpenProposals(world.main), QUESTION_KINDS, {
  connectionNames: {}, connectionInfo: {}, venueNames: {}, gameLabels: {}, sidePlayers: {}, personCandidates: {},
}).filter((card) => card.kind === "unknown_person");

/** What a card sends: its question and the others it showed. */
const shown = (card: Awaited<ReturnType<typeof cards>>[number]) => ({ proposalId: card.proposalId, version: card.version, samePerson: card.samePerson?.questions });

/** The new player is in both line-ups and has both goals. */
async function assertBound(playerId: number) {
  const lineups = (await world.main.select().from(schema.gameLineups)).filter((row) => row.playerId === playerId);
  assert.equal(lineups.length, 2, "a line-up row in each game");
  const goals = (await world.main.select().from(schema.gameEvents)).filter((row) => row.playerId === playerId);
  assert.deepEqual(goals.map((row) => row.playerName), [null, null]);
  const aliases = (await world.main.select().from(schema.playerAliases)).filter((alias) => alias.ownerId === playerId);
  assert.deepEqual(aliases.map((alias) => [alias.kind, alias.value]), [["external_id", NEW.lffId]], "the source's number, once");
}

describe("one person asked about in a roster and in game protocols", () => {
  test("is five questions and one card", async () => {
    await runOnce(world, black());
    assert.equal((await open()).length, 5);
    const [card, ...rest] = await cards();
    assert.deepEqual(rest, []);
    assert.deepEqual([card.samePerson?.questions.length, card.samePerson?.games], [4, 2]);
    assert.equal(card.proposalId, (await open()).find((row) => row.subjectKey.startsWith("who:entry:"))!.id, "the roster row answers");
  });

  for (const [which, pick] of [["the roster row", "who:entry:"], ["a protocol row", "who:game:"]] as const) {
    test(`«new player» on ${which} creates one player and closes them all; the next run changes nothing`, async () => {
      await runOnce(world, black());
      const row = (await open()).find((candidate) => candidate.subjectKey.startsWith(pick))!;
      const samePerson = (await open()).filter((other) => other.id !== row.id).map(input);
      assert.deepEqual(await applyProposal({ ...input(row), samePerson, choice: newPlayer() }, options()), { ok: true });
      const [player, ...others] = await namesakes();
      assert.deepEqual(others, []);
      assert.deepEqual(await open(), []);
      await assertBound(player.id);
      const before = await dumpData(world.main);
      world.harness.clock += HOUR;
      await runOnce(world, black());
      assert.deepEqual(await dumpData(world.main), before);
      assert.deepEqual((await proposalRows(world.main)).filter((proposal) => proposal.status === "open").map((proposal) => proposal.kind), []);
    });
  }

  test("«Saglabāt atbildes» does the same with the one answer of the card", async () => {
    await runOnce(world, black());
    const [card] = await cards();
    const done = await applyAnswers({
      answers: { [card.proposalId]: newPlayer() }, versions: { [card.proposalId]: card.version }, samePerson: { [card.proposalId]: card.samePerson!.questions },
    }, options());
    assert.deepEqual(done, { ok: { applied: 1 } });
    assert.equal((await namesakes()).length, 1);
    assert.deepEqual(await open(), []);
  });

  test("a line-up row whose protocol was replaced since is closed as outdated; the rest of the answer stands", async () => {
    await runOnce(world, black());
    const lineup = (await open()).find((row) => row.subjectKey.includes("|lineup|"))!;
    const before = JSON.stringify({ ...JSON.parse(lineup.beforeJson!), version: 999_999 });
    await world.main.update(schema.syncProposals).set({ beforeJson: before }).where(eq(schema.syncProposals.id, lineup.id));
    const [card] = await cards();
    assert.deepEqual(await applyProposal({ ...shown(card), choice: newPlayer() }, options()), { ok: true });
    assert.equal((await proposalRows(world.main)).find((row) => row.id === lineup.id)!.status, "outdated");
    const [player] = await namesakes();
    assert.equal((await world.main.select().from(schema.gameLineups)).filter((row) => row.playerId === player.id).length, 1);
  });

  test("a game that already has the chosen player in its line-up keeps its question; everything else is saved", async () => {
    await runOnce(world, black());
    const [game] = await world.main.select().from(schema.games).where(eq(schema.games.date, old.date));
    await world.main.insert(schema.gameLineups).values({ gameId: game.id, side: "home", playerId: world.sync.players.midfielder, isStarter: true, createdAt: START });
    const [card] = await cards();
    const refused = (await open()).find((row) => row.gameId === game.id && row.subjectKey.includes("|lineup|"))!;
    const outcome = await handleApply({ ...shown(card), draft: { kind: "player", playerId: world.sync.players.midfielder } }, handlerEnv());
    assert.deepEqual(outcome, { ok: true, message: `Atbilde saglabāta. ${OUTCOME_TEXTS.lineupTaken([`10.05.2026, ${CLUBS.black.name} – ${CLUBS.opponent.name}`])}` });
    assert.deepEqual((await open()).map((row) => row.id), [refused.id]);
    const goals = (await world.main.select().from(schema.gameEvents)).filter((row) => row.playerId === world.sync.players.midfielder);
    assert.equal(goals.length, 2, "the goals of both games are bound");
  });

  test("the same through «Saglabāt atbildes»", async () => {
    await runOnce(world, black());
    const [game] = await world.main.select().from(schema.games).where(eq(schema.games.date, old.date));
    await world.main.insert(schema.gameLineups).values({ gameId: game.id, side: "home", playerId: world.sync.players.midfielder, isStarter: true, createdAt: START });
    const [card] = await cards();
    const refused = (await open()).find((row) => row.gameId === game.id && row.subjectKey.includes("|lineup|"))!;
    const done = await applyAnswers({
      answers: { [card.proposalId]: { kind: "player", playerId: world.sync.players.midfielder } },
      versions: { [card.proposalId]: card.version }, samePerson: { [card.proposalId]: card.samePerson!.questions },
    }, options());
    assert.deepEqual(done, { ok: { applied: 1, leftOpen: [{ proposalId: refused.id, gameId: game.id }] } });
  });

  test("a question the admin's screen did not show stays open", async () => {
    await runOnce(world, black());
    const [card] = await cards();
    const [unseen, ...rest] = card.samePerson!.questions;
    // One left out (asked after the page was drawn) and one that changed since: neither is answered along.
    const [changed, ...seen] = rest;
    const done = await applyProposal(
      { proposalId: card.proposalId, version: card.version, samePerson: [{ ...changed, version: "old" }, ...seen], choice: newPlayer() }, options(),
    );
    assert.deepEqual(done, { ok: true });
    assert.deepEqual((await open()).map((row) => row.id).sort((a, b) => a - b), [unseen.proposalId, changed.proposalId].sort((a, b) => a - b));
  });

  for (const [button, send] of [
    ["«Saglabāt atbildes»", (item: object) => handleSaveAnswers({ items: [{ ...item, draft: { ...newPlayer("04.04.2011") } }] }, handlerEnv())],
    ["the group's «Noraidīt»", (item: object) => handleRejectGroup({ items: [item] }, handlerEnv())],
  ] as const) {
    test(`${button} takes along only the questions its request names, as they were shown`, async () => {
      await runOnce(world, black());
      const [card] = await cards();
      const [unseen, changed, ...seen] = card.samePerson!.questions;
      const outcome = await send({ proposalId: card.proposalId, version: card.version, samePerson: [{ ...changed, version: "old" }, ...seen] });
      assert.ok(outcome.ok, outcome.message);
      assert.deepEqual((await open()).map((row) => row.id).sort((a, b) => a - b), [unseen.proposalId, changed.proposalId].sort((a, b) => a - b));
    });
  }

  test("an old answer to the card writes nothing at all", async () => {
    await runOnce(world, black());
    const [card] = await cards();
    const stale = await applyAnswers({ answers: { [card.proposalId]: newPlayer() }, versions: { [card.proposalId]: "old" } }, options());
    assert.ok("stale" in stale);
    assert.deepEqual(await namesakes(), []);
    assert.equal((await open()).length, 5);
  });

  test("«Noraidīt» rejects them all, «Atvērt no jauna» of one brings them all back", async () => {
    await runOnce(world, black());
    const [card] = await cards();
    assert.deepEqual(await rejectProposal(shown(card), options()), { ok: true });
    assert.deepEqual(await open(), []);
    const rejected = (await proposalRows(world.main)).filter((row) => row.status === "rejected");
    assert.equal(rejected.length, 5);
    assert.deepEqual(await reopenProposal(input(rejected[2]), options()), { ok: true });
    assert.equal((await open()).length, 5);
  });

  test("answered on the roster row only (as before this rule), a run binds only the game it reads again", async () => {
    await runOnce(world, black());
    // The state older answers left: the player and the roster row exist, the protocol questions are open.
    const roster = (await open()).find((row) => row.subjectKey.startsWith("who:entry:"))!;
    const [player] = await world.main.insert(schema.players).values({ name: NEW.name, birthdate: NEW.birthdate, status: "active", isVisible: false, createdAt: START }).returning();
    await world.main.insert(schema.playerAliases).values({ ownerId: player.id, kind: "external_id", sourceType: "lff", value: NEW.lffId, createdAt: START });
    await world.main.insert(schema.entryRosters).values({ entryId: world.sync.entries.black, playerId: player.id, number: null, position: null, createdAt: START });
    world.harness.clock += HOUR;
    await runOnce(world, black());
    const left = await open();
    assert.ok(!left.some((row) => row.id === roster.id));
    assert.equal(left.length, 2, "the line-up and the goal of the game three weeks old stay asked");
    const [card, ...rest] = await cards();
    assert.deepEqual([rest.length, card.samePerson?.questions.length], [0, 1]);
    assert.deepEqual(await applyProposal({ ...shown(card), choice: { kind: "player", playerId: player.id } }, options()), { ok: true });
    assert.deepEqual(await open(), []);
    await assertBound(player.id);
  });

  test("two roster rows of one name with different birth dates are two people; their protocol rows stay single", async () => {
    pages([rosterRow(PEOPLE.striker), rosterRow(PEOPLE.midfielder), rosterRow(NEW), rosterRow({ name: NEW.name, lffId: "88002", birthdate: "2012-05-05" })]);
    // No source number in the protocols: nothing tells the two apart there.
    for (const game of [recent, old]) setProtocol(world, game, [], undefined, report);
    await runOnce(world, black());
    const built = await cards();
    assert.deepEqual(built.map((card) => card.samePerson), [undefined, undefined, undefined, undefined]);
    for (const card of built.filter((candidate) => candidate.input.type === "person" && candidate.input.birthdate !== null)) {
      const birthdate = card.input.type === "person" ? card.input.birthdate! : "";
      assert.deepEqual(await applyProposal({ proposalId: card.proposalId, version: card.version, choice: newPlayer(birthdate) }, options()), { ok: true });
    }
    assert.deepEqual((await namesakes()).map((player) => player.birthdate).sort(), ["2011-04-04", "2012-05-05"]);
    assert.equal((await open()).length, 2, "the two line-up rows still wait");
  });
});
