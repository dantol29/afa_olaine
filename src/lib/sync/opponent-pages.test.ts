import assert from "node:assert/strict";
import { describe, test } from "node:test";

import { collectOpponentPages, decideOpponentWrite, opponentBackfill, opponentHalf, OPPONENT_RETRY_MS, type GameSideColumns } from "@/lib/sync/opponent-pages";
import type { ObservedGame, ObservedLineupRow, Side } from "@/lib/sync/types";
import {
  BLACK, blackConnection, blackSide, gameRow, knownGame, observed, emptyRows, OPPONENT, opponentSide, orangeSide, protocol, readOk, side, snapshot,
} from "../../../test/sync-builders";

const world = snapshot({ connections: [blackConnection()] });
const url = "https://lff.lv/speles/game-9001/";
const row = (at: Side, sequence: number, name: string, over: Partial<ObservedLineupRow> = {}): ObservedLineupRow => ({
  side: at, sequence, number: 7, person: { name, personId: null }, isStarter: true, isCaptain: false, isGoalkeeper: false, ...over,
});
const page = protocol({
  lineups: [row("home", 1, "Mājas Spēlētājs"), row("away", 4, "Viesu Otrais", { isStarter: false }), row("away", 2, "Viesu Pirmais", { person: { name: "Viesu Pirmais", personId: "700" }, isCaptain: true })],
  coaches: [{ side: "away", sequence: 1, name: "Viesu Treneris", roleText: null }, { side: "home", sequence: 1, name: "Mājas Treneris", roleText: null }],
});
const game = (over: Partial<ObservedGame> = {}) => observed({
  externalId: "9001", protocolUrl: url, home: blackSide(), away: opponentSide(), protocol: { kind: "read", protocol: page }, ...over,
});
const ours: GameSideColumns = { homeEntryId: BLACK.entryId, awayEntryId: null, homeOpponentId: null, awayOpponentId: OPPONENT.id };
const pagesOf = (observation: ObservedGame) => collectOpponentPages([readOk(BLACK.sourceId, [observation])], world);
const halfOf = (observation: ObservedGame, sides = ours) => opponentHalf(pagesOf(observation)[0].observation, sides, BLACK.entryId);

describe("the opponent's half", () => {
  test("is taken by the page's sides, in page order, whichever way the stored game is turned", () => {
    const half = halfOf(game())!;
    assert.equal(half.opponentId, OPPONENT.id);
    assert.deepEqual(half.players.map((player) => [player.name, player.personId, player.isStarter, player.isCaptain, player.order]),
      [["Viesu Pirmais", "700", true, true, 0], ["Viesu Otrais", null, false, false, 1]]);
    assert.deepEqual(half.coaches, [{ name: "Viesu Treneris", role: null, order: 0 }]);
    const reversed = halfOf(game({ home: opponentSide(), away: blackSide() }))!;
    assert.deepEqual(reversed.players.map((player) => player.name), ["Mājas Spēlētājs"]);
    assert.deepEqual(halfOf(game(), { homeEntryId: null, awayEntryId: BLACK.entryId, homeOpponentId: OPPONENT.id, awayOpponentId: null }), half);
  });

  test("is not taken for another team, an unknown one or a game of two of our teams", () => {
    assert.equal(halfOf(game(), { ...ours, awayOpponentId: 51 }), null);
    assert.equal(halfOf(game({ away: side("Nezināms klubs", "2999") })), null);
    assert.equal(halfOf(game({ away: orangeSide() }), { homeEntryId: 1, awayEntryId: 2, homeOpponentId: null, awayOpponentId: null }), null);
  });

  test("only asked pages with a number are collected", () => {
    assert.equal(pagesOf(game({ protocol: { kind: "skipped" } })).length, 0);
    assert.equal(pagesOf(game({ externalId: null })).length, 0);
    assert.deepEqual(pagesOf(game({ protocol: { kind: "unread", reason: "нет ответа" } })).map((found) => found.read), [false]);
    assert.deepEqual(halfOf(game({ protocol: { kind: "read", protocol: protocol({ lineups: null, coaches: [] }) } }))!.players, []);
  });
});

describe("what is written", () => {
  const found = pagesOf(game())[0];
  const half = halfOf(game());
  const empty = { opponentId: OPPONENT.id, players: [], coaches: [] };
  const first = decideOpponentWrite(null, half, found, 100);
  assert.ok(first.kind === "insert");
  const stored = { data: first.values.data, triedAt: 100, readAt: 100 };

  test("a first read is stored; without a half only the attempt is", () => {
    assert.deepEqual([first.values.triedAt, first.values.readAt, first.values.createdAt], [100, 100, 100]);
    assert.deepEqual(decideOpponentWrite(null, null, found, 100), { kind: "insert", values: { data: null, triedAt: 100, readAt: null, createdAt: 100 } });
    assert.deepEqual(decideOpponentWrite(stored, null, found, 200), { kind: "update", set: { triedAt: 200 } });
  });

  test("the same data writes nothing, an empty read over people only the time; another page's empty read replaces", () => {
    assert.deepEqual(decideOpponentWrite(stored, half, found, 200), { kind: "none" });
    assert.deepEqual(decideOpponentWrite(stored, empty, found, 200), { kind: "update", set: { triedAt: 200 } });
    assert.equal(decideOpponentWrite(stored, empty, { ...found, url: `${url}new/` }, 200).kind, "update");
    assert.equal(decideOpponentWrite({ ...stored, data: null }, empty, found, 200).kind, "update");
  });
});

describe("pages to read only for the opponent", () => {
  const NOW = 10 * OPPONENT_RETRY_MS;
  const stored = { ...emptyRows(), referees: [{ name: "Tiesnesis", roleText: null, sequence: 1 }] };
  const loaded = (number: string, over: { url?: string; opponent?: number | null; protocol?: typeof stored } = {}) => knownGame({
    row: gameRow({ id: Number(number), ...ours, awayOpponentId: over.opponent === undefined ? OPPONENT.id : over.opponent }),
    protocol: over.protocol ?? stored,
    links: [{ sourceId: BLACK.sourceId, externalId: number, url: over.url ?? url }],
  } as never);
  const listed = (number: string) => game({ externalId: number, protocol: { kind: "skipped" } });
  const chosen = (games: ReturnType<typeof loaded>[], attempts = new Map(), wanted = new Map<number, Set<string>>(), limit?: number) =>
    opponentBackfill([readOk(BLACK.sourceId, [listed("1"), listed("2")])], { ...world, games }, wanted, attempts, () => true, NOW, limit);

  test("a loaded game without a record is read; not a page read anyway, an unloaded one or one without an opponent", () => {
    assert.deepEqual([...chosen([loaded("1")])], [[BLACK.sourceId, new Set([url])]]);
    assert.equal(chosen([loaded("1")], new Map(), new Map([[BLACK.sourceId, new Set([url])]])).size, 0);
    assert.equal(chosen([]).size, 0);
    assert.equal(chosen([loaded("1", { protocol: emptyRows() as typeof stored })]).size, 0);
    assert.equal(chosen([loaded("1", { opponent: null })]).size, 0);
    assert.equal(chosen([loaded("1", { url: `${url}old/` })]).size, 0);
  });

  test("an unusable record is read again a day after the last attempt", () => {
    const attempt = (triedAt: number) => new Map([[`${BLACK.sourceId}|1`, { data: null, triedAt }]]);
    assert.equal(chosen([loaded("1")], attempt(NOW - OPPONENT_RETRY_MS + 1)).size, 0);
    assert.equal(chosen([loaded("1")], attempt(NOW - OPPONENT_RETRY_MS)).size, 1);
  });

  test("a run asks for at most the limit: never tried first, then the longest untried", () => {
    const [second, third] = [`${url}2/`, `${url}3/`];
    const games = [loaded("1"), loaded("2", { url: second }), loaded("3", { url: third })];
    const list = [game({ externalId: "1", protocol: { kind: "skipped" } }),
      game({ externalId: "2", protocolUrl: second, date: "2026-05-02", protocol: { kind: "skipped" } }),
      game({ externalId: "3", protocolUrl: third, date: "2026-05-03", protocol: { kind: "skipped" } })];
    const attempts = new Map([["1", NOW - 2 * OPPONENT_RETRY_MS], ["2", NOW - 3 * OPPONENT_RETRY_MS]]
      .map(([number, triedAt]) => [`${BLACK.sourceId}|${number}`, { data: null, triedAt: triedAt as number }]));
    const taken = (limit: number) => opponentBackfill(
      [readOk(BLACK.sourceId, list)], { ...world, games }, new Map(), attempts, () => true, NOW, limit,
    ).get(BLACK.sourceId) ?? new Set();
    assert.deepEqual([...taken(0)], []);
    assert.deepEqual([...taken(1)], [third]);
    assert.deepEqual([...taken(2)], [third, second]);
  });

  test("only LFF connections are read", () => {
    const viola = { ...world, games: [loaded("1")], connections: world.connections.map((conn) => ({ ...conn, type: "viola" as const })) };
    assert.equal(opponentBackfill([readOk(BLACK.sourceId, [listed("1")])], viola, new Map(), new Map(), () => true, NOW).size, 0);
  });
});
