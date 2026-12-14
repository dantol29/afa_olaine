import assert from "node:assert/strict";
import { beforeEach, describe, test } from "node:test";

import { eq } from "drizzle-orm";

import * as schema from "@/db/schema";
import { applyProposal, type Choice } from "@/lib/sync/proposals/answer";
import { proposalVersion } from "@/lib/sync/proposals/version";
import { START } from "@/lib/sync/run/run-test-support";
import { withWrite } from "@/lib/write/audit-write";
import { TEST_ADMIN_ID } from "../../../test/db";
import { BLACK_TEAM_URL, ORANGE_TEAM_URL, PEOPLE } from "../../../test/sync-database";
import type { PageEvent, PageGame, PageReport } from "../../../test/sync-pages";
import {
  CLUBS, createSyncWorld, gameRows, proposalRows, protocolUrl, runOnce, runRows, setProtocol, setTeamPage, type SyncWorld,
} from "../../../test/sync-run";

// Scenarios of the final review of the 1.0.0 switch, on a real database file between real runs. The clock is START
// (2026-06-01, 12:00 in Riga): `played` and `derby` started the day before (inside the 48-hour window), `ahead` is to
// come. Every name is invented.

const HOUR = 60 * 60 * 1000;
const played: PageGame = {
  id: "9001", date: "2026-05-31", time: "10:00", home: CLUBS.black, away: CLUBS.opponent, score: [2, 0], protocol: "/speles/game-9001/",
};
const derby: PageGame = { ...played, id: "9002", home: CLUBS.black, away: CLUBS.orange, score: [0, 0], protocol: "/speles/game-9002/" };
const ahead: PageGame = { id: "9004", date: "2026-06-07", time: "12:00", home: CLUBS.black, away: CLUBS.otherOpponent };
const striker = { name: PEOPLE.striker.name, id: PEOPLE.striker.lffId };
const stranger = { name: "Pēteris Kalniņš" };
const goal = (player: PageEvent["player"]): PageEvent => ({ side: "home", kind: "goal", minute: null, player });
const rosterRow = (person: { name: string; lffId: string; birthdate: string }) => ({ personId: person.lffId, name: person.name, birthDate: person.birthdate });

let world: SyncWorld;

const blackPage = (games: PageGame[]) => setTeamPage(world, BLACK_TEAM_URL, CLUBS.black, games, [rosterRow(PEOPLE.striker), rosterRow(PEOPLE.midfielder)]);
const orangePage = (games: PageGame[]) => setTeamPage(world, ORANGE_TEAM_URL, CLUBS.orange, games, [rosterRow(PEOPLE.orangePlayer)]);
const orangeOnly: PageGame = { id: "9003", date: "2026-06-08", time: "12:00", home: CLUBS.otherOpponent, away: CLUBS.orange };

beforeEach(async () => {
  world = await createSyncWorld();
  world.harness.clock = START;
  orangePage([orangeOnly]);
});

type Row = typeof schema.syncProposals.$inferSelect;
const apply = (row: Row, choice?: Choice) => applyProposal(
  { proposalId: row.id, version: proposalVersion(row), choice },
  { userId: TEST_ADMIN_ID, db: world.main, afterCommit: () => {}, now: () => world.harness.clock },
);
const nextRun = async () => {
  world.harness.clock += HOUR;
  await runOnce(world);
};
const open = async (kind: string) => (await proposalRows(world.main)).filter((row) => row.status === "open" && row.kind === kind);
const onGame = async (date: string) => (await gameRows(world.main)).filter((game) => game.date === date);
const content = (row: Row) => (JSON.parse(row.afterJson!) as { content: { side: string; number: number; name: string } }).content;
const gameIdOn = async (date: string) => (await onGame(date))[0].id;
const lineups = async () => world.main.select().from(schema.gameLineups).where(eq(schema.gameLineups.gameId, await gameIdOn(derby.date)));
const eventsOn = async (date: string) => (await world.main.select().from(schema.gameEvents).where(eq(schema.gameEvents.gameId, await gameIdOn(date))))
  .sort((a, b) => (a.sequence ?? 0) - (b.sequence ?? 0));
const newPlayer = (name: string): Choice => ({ kind: "newPlayer", name, birthdate: "2011-02-03", status: "active", approximateDate: false });

describe("1: one line-up row with an unknown player of ours on each side", () => {
  const report: PageReport = { home: [{ number: 3, name: "Gatis Mājnieks" }], away: [{ number: 8, name: "Uldis Viesis" }] };
  beforeEach(async () => {
    blackPage([derby]);
    orangePage([derby]);
    setProtocol(world, derby, [], [], report);
    await runOnce(world);
  });

  test("two questions, each answered for its own side, and nothing is asked again", async () => {
    const questions = await open("unknown_person");
    assert.deepEqual(questions.map((row) => [content(row).side, content(row).number]).sort(), [["away", 8], ["home", 3]]);
    const away = questions.find((row) => content(row).side === "away")!;
    assert.deepEqual(await apply(away, newPlayer("Uldis Viesis")), { ok: true });
    assert.deepEqual((await lineups()).map((row) => [row.side, row.number]), [["away", 8]]);
    const home = (await open("unknown_person"))[0];
    assert.deepEqual(await apply(home, newPlayer("Gatis Mājnieks")), { ok: true });
    await nextRun();
    assert.deepEqual((await lineups()).map((row) => [row.side, row.number]).sort(), [["away", 8], ["home", 3]]);
    assert.deepEqual(await open("unknown_person"), []);
  });

  test("a stored question whose waiting row is another one is refused: nothing is written", async () => {
    const question = (await open("unknown_person")).find((row) => content(row).side === "away")!;
    const after = JSON.parse(question.afterJson!) as { deferred: { row: { side: string; number: number } } };
    after.deferred.row = { ...after.deferred.row, side: "home", number: 3 };
    await world.main.update(schema.syncProposals).set({ afterJson: JSON.stringify(after) }).where(eq(schema.syncProposals.id, question.id));
    const [broken] = (await proposalRows(world.main)).filter((row) => row.id === question.id);
    const result = await apply(broken, newPlayer("Uldis Viesis"));
    assert.ok("stale" in result && result.stale.current?.status === "outdated", JSON.stringify(result));
    assert.deepEqual(await lineups(), []);
  });
});

describe("2: two namesakes' goals answered, then the source names one of them by number", () => {
  const goals = async () => (await eventsOn(played.date)).map((event) => event.playerId ?? event.playerName);

  for (const [first, second] of [["striker", "midfielder"], ["midfielder", "striker"]] as const) {
    test(`the confirmed author is kept and the other goal is asked about (answers ${first}, ${second})`, async () => {
      blackPage([played]);
      setProtocol(world, played, [goal(stranger), goal(stranger)]);
      await runOnce(world);
      const ids = world.sync.players;
      const questions = (await open("unknown_person")).sort((a, b) => a.subjectKey.localeCompare(b.subjectKey));
      assert.deepEqual(await apply(questions[0], { kind: "player", playerId: ids[first] }), { ok: true });
      assert.deepEqual(await apply(questions[1], { kind: "player", playerId: ids[second] }), { ok: true });
      assert.deepEqual(await goals(), [ids[first], ids[second]]);

      const named = { name: PEOPLE[first].name, id: PEOPLE[first].lffId };
      setProtocol(world, played, [goal(named), goal(stranger)]);
      await nextRun();
      assert.deepEqual(await goals(), [ids[first], stranger.name]);
      const [again, ...others] = await open("unknown_person");
      assert.equal(others.length, 0);
      assert.deepEqual(await apply(again, { kind: "player", playerId: ids[second] }), { ok: true });
      await nextRun();
      await nextRun();
      assert.deepEqual(await goals(), [ids[first], ids[second]]);
      assert.deepEqual(await open("unknown_person"), []);
    });
  }
});

describe("2: a number that contradicts an answer drops it", () => {
  test("the dropped answer is outdated with the time it was dropped", async () => {
    blackPage([played]);
    setProtocol(world, played, [goal(stranger), goal(stranger)]);
    await runOnce(world);
    const { striker, midfielder } = world.sync.players;
    const questions = (await open("unknown_person")).sort((a, b) => a.subjectKey.localeCompare(b.subjectKey));
    await apply(questions[0], { kind: "player", playerId: striker });
    await apply(questions[1], { kind: "player", playerId: midfielder });
    setProtocol(world, played, [goal({ name: stranger.name, id: PEOPLE.midfielder.lffId }), goal(stranger)]);
    await nextRun();
    const [again] = await open("unknown_person");
    assert.deepEqual(await apply(again, { kind: "player", playerId: striker }), { ok: true });
    const outdated = (await proposalRows(world.main)).filter((row) => row.status === "outdated");
    const dropped = outdated.find((row) => row.id === questions[0].id);
    assert.equal(dropped?.resolvedAt, world.harness.clock, "the answer the number contradicts, at the time it was dropped");
  });
});

describe("2: the source adds a number to one of two goals written the same way", () => {
  const goals = async () => (await eventsOn(played.date)).map((event) => event.playerId ?? event.playerName);
  type Who = "striker" | "midfielder" | "orangePlayer";
  const numbered = (who: Who) => goal({ name: stranger.name, id: PEOPLE[who].lffId });
  const page = (first: PageEvent, second: PageEvent) => setProtocol(world, played, [first, second]);
  const plain = goal(stranger);

  /** Both goals asked about and answered: the first is the striker's, the second the midfielder's. */
  beforeEach(async () => {
    blackPage([played]);
    page(plain, plain);
    await runOnce(world);
    const questions = (await open("unknown_person")).sort((a, b) => a.subjectKey.localeCompare(b.subjectKey));
    await apply(questions[0], { kind: "player", playerId: world.sync.players.striker });
    await apply(questions[1], { kind: "player", playerId: world.sync.players.midfielder });
  });

  const stays = async (expected: (number | string)[], asked: number) => {
    await nextRun();
    await nextRun();
    assert.deepEqual(await goals(), expected);
    assert.equal((await open("unknown_person")).length, asked);
  };
  /** The one open question, answered with `who`. */
  const answerOpen = async (who: Who) => {
    const [question, ...others] = await open("unknown_person");
    assert.equal(others.length, 0);
    assert.deepEqual(await apply(question, { kind: "player", playerId: world.sync.players[who] }), { ok: true });
  };

  test("the same page keeps both answers and asks nothing", async () => {
    const { striker: a, midfielder: b } = world.sync.players;
    await stays([a, b], 0);
  });

  test("a number that agrees with the answer of its goal keeps the other answer", async () => {
    const { striker: a, midfielder: b } = world.sync.players;
    page(numbered("striker"), plain);
    await stays([a, b], 0);
    page(plain, numbered("midfielder"));
    await stays([a, b], 0);
  });

  for (const [at, who] of [[0, "midfielder"], [1, "striker"], [0, "orangePlayer"], [1, "orangePlayer"]] as const) {
    for (const again of ["striker", "midfielder"] as const) {
      test(`goal ${at} gets the number of the ${who}: the other goal is asked about again (answered ${again})`, async () => {
        const ids = world.sync.players;
        page(at === 0 ? numbered(who) : plain, at === 1 ? numbered(who) : plain);
        await nextRun();
        const expected: (number | string)[] = at === 0 ? [ids[who], stranger.name] : [stranger.name, ids[who]];
        await stays(expected, 1);
        await answerOpen(again);
        expected[1 - at] = ids[again];
        await stays(expected, 0);
      });
    }
  }

  test("the number gone again: the answer it contradicted does not come back", async () => {
    const { striker: a, midfielder: b } = world.sync.players;
    page(numbered("midfielder"), plain);
    await nextRun();
    await answerOpen("striker");
    page(plain, plain);
    await nextRun();
    assert.deepEqual(await goals(), [stranger.name, a]);
    await answerOpen("midfielder");
    await stays([b, a], 0);
  });
});

/** The database as the run's reads see it, with `edit` made right after the first game's journal history was read. */
function editedWhileReading(edit: () => Promise<unknown>): SyncWorld["main"] {
  let done = false;
  return new Proxy(world.main, {
    get(target, key) {
      if (key !== "select") {
        const value = Reflect.get(target, key) as unknown;
        return typeof value === "function" ? value.bind(target) : value;
      }
      return (...args: []) => {
        const builder = target.select(...args);
        if (args.length > 0) return builder;
        return {
          from(table: Parameters<typeof builder.from>[0]) {
            const query = builder.from(table);
            if (table !== schema.auditLog || done) return query;
            return {
              where: (condition: Parameters<typeof query.where>[0]) => ({
                orderBy: (order: Parameters<typeof query.orderBy>[0]) => ({
                  then: (resolve: (rows: unknown) => unknown, reject: (error: unknown) => unknown) =>
                    query.where(condition).orderBy(order as never).then(async (rows) => {
                      if (!done) {
                        done = true;
                        await edit();
                      }
                      return rows;
                    }).then(resolve, reject),
                }),
              }),
            };
          },
        };
      };
    },
  });
}

describe("4: the protocol is edited while the run reads the game", () => {
  test("the admin's row is not deleted by the replacement", async () => {
    blackPage([played]);
    setProtocol(world, played, [goal(striker), goal(striker)]);
    await runOnce(world);
    const [game] = await onGame(played.date);
    setProtocol(world, played, [goal(striker), goal(striker)], ["Cits Spriedums"]);
    world.harness.deps.db = editedWhileReading(() => withWrite(
      { actor: "admin", userId: TEST_ADMIN_ID, afterCommit: () => {} },
      (writer) => writer.insert(schema.gameReferees, { gameId: game.id, name: "Ar Roku Ierakstīts", roleText: null, createdAt: START }),
      world.other,
    ));
    await nextRun();
    const names = (await world.main.select().from(schema.gameReferees).where(eq(schema.gameReferees.gameId, game.id))).map((row) => row.name);
    assert.ok(names.includes("Ar Roku Ierakstīts"), names.join(", "));
  });
});

describe("5: the source repeats a row without a game number", () => {
  const numberless: PageGame = { ...ahead, id: null, time: "10:00" };

  const lastBlackRun = async () => (await runRows(world.main)).filter((row) => row.sourceId === world.sync.sources.black).at(-1)!;

  test("identical rows are never merged silently: no game, one question", async () => {
    blackPage([numberless, numberless]);
    await runOnce(world);
    await nextRun();
    assert.equal((await onGame(numberless.date)).length, 0);
    assert.equal((await open("same_time")).length, 1);
    const run = await lastBlackRun();
    assert.deepEqual([run.status, run.errorText], ["success", null]);
  });

  test("«one game» is not offered while the opponent is unknown: the answer would be lost once it is matched", async () => {
    const unknown = { ...numberless, away: { ...CLUBS.otherOpponent, clubId: "99999", name: "FK Nezināmie" } };
    blackPage([unknown, unknown]);
    await runOnce(world);
    const [question] = await open("same_time");
    assert.equal(question.beforeJson, null);
    assert.deepEqual(await apply(question), { refused: "unsupported" });
  });

  test("«one game»: the next loads create it, update it and ask nothing while the rows stay identical", async () => {
    blackPage([numberless, numberless]);
    await runOnce(world);
    const [question] = await open("same_time");
    assert.deepEqual(await apply(question), { ok: true });
    assert.equal((await onGame(numberless.date)).length, 0, "the answer itself writes nothing");
    await nextRun();
    assert.equal((await onGame(numberless.date)).length, 1);
    const moved = { ...numberless, score: [3, 1] as [number, number], round: "2. kārta" };
    blackPage([moved, moved]);
    world.harness.clock = Date.parse("2026-06-07T15:00:00Z");
    await nextRun();
    const games = await onGame(numberless.date);
    assert.deepEqual([games.length, games[0].homeScore, games[0].awayScore, games[0].round], [1, 3, 1, "2. kārta"]);
    assert.deepEqual(await open("same_time"), []);
    assert.deepEqual(await open("same_game"), []);
  });

  test("«one game» on a stored game: it is updated, not frozen; rows that later differ are asked again", async () => {
    blackPage([numberless]);
    await runOnce(world);
    blackPage([numberless, numberless]);
    await nextRun();
    const [question] = await open("same_time");
    assert.deepEqual(await apply(question), { ok: true });
    const moved = { ...numberless, round: "2. kārta" };
    blackPage([moved, moved]);
    await nextRun();
    let games = await onGame(numberless.date);
    assert.deepEqual([games.length, games[0].round], [1, "2. kārta"]);
    assert.deepEqual(await open("same_time"), []);
    blackPage([moved, { ...moved, venue: "Demo halle" }]);
    await nextRun();
    games = await onGame(numberless.date);
    assert.equal(games.length, 1);
    const [again] = await open("same_time");
    assert.ok(again && again.id !== question.id);
    assert.deepEqual(await apply(again), { refused: "unsupported" }, "rows that differ cannot be one game");
  });

  test("rows that differ: one stored game and a question, also on the repeat", async () => {
    blackPage([numberless]);
    await runOnce(world);
    blackPage([numberless, { ...numberless, venue: "Demo halle" }]);
    await nextRun();
    assert.equal((await onGame(numberless.date)).length, 1);
    assert.equal((await open("same_time")).length, 1);
    await nextRun();
    assert.equal((await onGame(numberless.date)).length, 1);
    assert.equal((await open("same_time")).length, 1);
    assert.deepEqual(await open("game_missing"), []);
  });

  test("10:00 and 16:00 stay two games", async () => {
    blackPage([numberless]);
    await runOnce(world);
    blackPage([numberless, { ...numberless, time: "16:00" }]);
    await nextRun();
    assert.equal((await onGame(numberless.date)).length, 2);
    assert.deepEqual(await open("same_time"), []);
  });
});

describe("8: an unknown result mark after «Pārcelts»", () => {
  test("the game stays postponed and the load is partial", async () => {
    blackPage([{ ...ahead, mark: "Pārcelts" }]);
    await runOnce(world);
    assert.equal((await onGame(ahead.date))[0].status, "postponed");
    blackPage([{ ...ahead, mark: "Atcelts" }]);
    await nextRun();
    assert.equal((await onGame(ahead.date))[0].status, "postponed");
    const run = (await runRows(world.main)).filter((row) => row.sourceId === world.sync.sources.black).at(-1)!;
    assert.equal(run.status, "partial");
    assert.match(run.errorText!, /unknownResultMark/);
  });
});

describe("12: an own goal", () => {
  const ownGoal: PageEvent = { side: "away", kind: "ownGoal", minute: 10, player: striker };
  const game: PageGame = { ...played, id: "9005", home: CLUBS.opponent, away: CLUBS.black, score: [1, 0], protocol: "/speles/game-9005/" };

  test("«which side?» of our own goal takes our player with the side the goal counts for", async () => {
    blackPage([game]);
    // The running score disagrees with the row's club, so the source gives no side.
    setProtocol(world, game, [{ ...ownGoal, running: "0:1" }]);
    await runOnce(world);
    const [question] = await open("side_unknown");
    assert.deepEqual(await apply(question, { kind: "side", side: "home", playerId: world.sync.players.striker }), { ok: true });
    const events = async () => (await eventsOn(game.date)).map((event) => [event.side, event.playerId, event.playerName]);
    assert.deepEqual(await events(), [["home", world.sync.players.striker, null]]);
    await nextRun();
    await nextRun();
    assert.deepEqual(await events(), [["home", world.sync.players.striker, null]]);
    assert.deepEqual(await open("side_unknown"), []);
  });
});

describe("15: the list shows one game number twice", () => {
  test("no other game is taken for gone", async () => {
    blackPage([played, ahead]);
    setProtocol(world, played, [goal(striker), goal(striker)]);
    await runOnce(world);
    blackPage([played, { ...played, score: [3, 0] }]);
    await nextRun();
    assert.deepEqual(await open("game_missing"), []);
  });
});

describe("19: protocol pages that cannot be read", () => {
  test("the load is partial and says how many and why", async () => {
    blackPage([played]);
    world.pages[protocolUrl(played.protocol!)] = "<!DOCTYPE html><html><body><p>nekas</p></body></html>";
    await runOnce(world);
    const rows = await runRows(world.main);
    const black = rows.find((row) => row.sourceId === world.sync.sources.black)!;
    assert.equal(black.status, "partial");
    assert.match(black.errorText!, /protokoli nav nolasīti: 1 \(nepazīstams lapas izkārtojums: 1\)/);
    assert.equal(rows.find((row) => row.sourceId === null)!.status, "partial");
  });
});

describe("2: one goal answered, then the source shows two and names the second as the same player", () => {
  test("the first is asked about again, not given him by its place; answered with him, both stay his", async () => {
    // A namesake, so the name alone never says who scored.
    for (const ownerId of [world.sync.players.striker, world.sync.players.midfielder]) {
      await world.main.insert(schema.playerAliases).values({ ownerId, kind: "name", sourceType: null, value: stranger.name, createdAt: 1 });
    }
    blackPage([played]);
    setProtocol(world, played, [goal(stranger)]);
    await runOnce(world);
    const striker = world.sync.players.striker;
    const [question] = await open("unknown_person");
    assert.deepEqual(await apply(question, { kind: "player", playerId: striker }), { ok: true });

    setProtocol(world, played, [goal(stranger), goal({ name: stranger.name, id: PEOPLE.striker.lffId })]);
    await nextRun();
    const goals = async () => (await eventsOn(played.date)).map((event) => event.playerId ?? event.playerName);
    assert.deepEqual(await goals(), [stranger.name, striker]);
    const [again, ...others] = await open("unknown_person");
    assert.equal(others.length, 0);
    assert.deepEqual(await apply(again, { kind: "player", playerId: striker }), { ok: true });
    await nextRun();
    await nextRun();
    assert.deepEqual(await goals(), [striker, striker]);
    assert.deepEqual(await open("unknown_person"), []);
  });
});
