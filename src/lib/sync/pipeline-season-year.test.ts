import assert from "node:assert/strict";
import { beforeEach, describe, test } from "node:test";

import { eq } from "drizzle-orm";

import * as schema from "@/db/schema";
import { loadSourcePreview } from "@/lib/sync/preview/load";
import { MINUTE, START } from "@/lib/sync/run/run-test-support";
import { BLACK_TEAM_URL, ORANGE_TEAM_URL, PEOPLE } from "../../../test/sync-database";
import type { PageGame } from "../../../test/sync-pages";
import { CLUBS, createSyncWorld, runOnce, runRows, setProtocol, setTeamPage, type SyncWorld } from "../../../test/sync-run";

// A game of another year than the season's name: said in the check and in the run's row, never a reason for «partial»
// or for a letter. Invented pages; the clock is START (2026-06-01).

const played: PageGame = {
  id: "9001", date: "2026-05-31", time: "10:00", home: CLUBS.black, away: CLUBS.opponent, score: [2, 1], protocol: "/speles/game-9001/",
};
const later: PageGame = { id: "9002", date: "2026-06-06", time: "11:00", home: CLUBS.black, away: CLUBS.opponent, protocol: "/speles/game-9002/" };
const orange: PageGame = { id: "9003", date: "2026-06-07", time: "11:00", home: CLUBS.orange, away: CLUBS.opponent, protocol: "/speles/game-9003/" };
const rosterRow = (person: { name: string; lffId: string; birthdate: string }) => ({ personId: person.lffId, name: person.name, birthDate: person.birthdate });

let world: SyncWorld;

beforeEach(async () => {
  world = await createSyncWorld();
  world.harness.clock = START;
  setTeamPage(world, BLACK_TEAM_URL, CLUBS.black, [played, later], [rosterRow(PEOPLE.striker)]);
  setTeamPage(world, ORANGE_TEAM_URL, CLUBS.orange, [orange], [rosterRow(PEOPLE.orangePlayer)]);
  setProtocol(world, orange, [], []);
  setProtocol(world, played, []);
  setProtocol(world, later, [], []);
});

/** Renames the season of the «black» connection. */
async function nameSeason(name: string) {
  const [row] = await world.main.select({ id: schema.championships.seasonId }).from(schema.sources)
    .innerJoin(schema.entries, eq(schema.entries.id, schema.sources.entryId))
    .innerJoin(schema.championships, eq(schema.championships.id, schema.entries.championshipId))
    .where(eq(schema.sources.id, world.sync.sources.black));
  await world.main.update(schema.seasons).set({ name }).where(eq(schema.seasons.id, row.id));
}

async function lastRows() {
  const rows = await runRows(world.main);
  const whole = rows.filter((row) => row.sourceId === null).at(-1)!;
  return { whole, black: rows.filter((row) => row.sourceId === world.sync.sources.black).at(-1)! };
}

async function run() {
  world.harness.clock += 60 * MINUTE;
  assert.ok("runId" in await runOnce(world));
  return lastRows();
}

async function checkWarning() {
  const loaded = await loadSourcePreview(world.harness.deps, world.sync.sources.black);
  assert.equal(loaded.state, "ok", JSON.stringify(loaded));
  return (loaded as Extract<typeof loaded, { state: "ok" }>).preview;
}

const WARNING = /^Brīdinājums: gads neatbilst sezonai „2027”, spēles: 2 \(31\.05\.2026\., 06\.06\.2026\.\)$/;

describe("the season's year", () => {
  test("the check and the run say the same; the run stays «success» and sends no letter for it", async () => {
    await run();
    const letters = world.harness.sent.length;
    await nameSeason("2027");
    const preview = await checkWarning();
    assert.match(preview.warning ?? "", WARNING);
    assert.equal(preview.partial, false);
    assert.deepEqual(preview.problems, []);
    const { whole, black } = await run();
    assert.deepEqual([black.status, black.errorText, whole.status], ["success", preview.warning, "success"]);
    assert.equal(world.harness.sent.length, letters);
  });

  test("a game of two other clubs in the list is not counted", async () => {
    const theirs: PageGame = { id: "9090", date: "2024-03-01", time: "10:00", home: CLUBS.opponent, away: { name: "Svešie", clubId: "2999" }, protocol: null };
    setTeamPage(world, BLACK_TEAM_URL, CLUBS.black, [played, later, theirs], [rosterRow(PEOPLE.striker)]);
    await nameSeason("2026");
    const preview = await checkWarning();
    assert.equal(preview.listed, 3, "the list was read with their game");
    assert.equal(preview.warning, null);
    assert.doesNotMatch((await run()).black.errorText ?? "", /Brīdinājums/);
  });

  test("a winter season takes both years", async () => {
    await nameSeason("2025/26");
    assert.equal((await checkWarning()).warning, null);
    assert.equal((await run()).black.errorText, null);
  });

  test("beside a partial read it makes no new letter, appearing or gone", async () => {
    delete world.pages["https://lff.lv/speles/game-9001/"];
    const first = await run();
    assert.equal(first.black.status, "partial");
    const letters = world.harness.sent.length;
    assert.ok(letters > 0, "the first partial read sends its letter");

    await nameSeason("2027");
    const warned = await run();
    assert.equal(warned.black.status, "partial");
    assert.match(warned.black.errorText ?? "", /^protokoli nav nolasīti: 1 .*; Brīdinājums: gads /);
    assert.equal(world.harness.sent.length, letters);

    await nameSeason("2026");
    assert.doesNotMatch((await run()).black.errorText ?? "", /Brīdinājums/);
    assert.equal(world.harness.sent.length, letters);
  });
});
