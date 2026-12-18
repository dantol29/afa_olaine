import assert from "node:assert/strict";
import { before, describe, test } from "node:test";

import { eq } from "drizzle-orm";

import * as schema from "@/db/schema";
import { mergePlayers, planPlayerMerge } from "@/app/admin/(protected)/speletaji/player-merge-writes";
import { createMapFetcher, type MapPage } from "@/lib/sync/fetch";
import { runSync } from "@/lib/sync/pipeline";
import { createHarness, type Harness } from "@/lib/sync/run/run-test-support";
import { startSyncRun } from "@/lib/sync/run/start";
import { insertDataset } from "../../../test/dataset";
import { applySchema, db, TEST_ADMIN_ID, insertTestAdmin } from "../../../test/db";
import { formData } from "../../../test/form";
import { BLACK_TEAM_URL, CID, CLUBS, insertSyncData, ORANGE_TEAM_URL, PEOPLE, type SyncData } from "../../../test/sync-database";
import { lffProtocolPage, lffTeamPage, type PageGame, type PageReport } from "../../../test/sync-pages";
import { proposalRows, protocolUrl, runRows } from "../../../test/sync-run";

// The case the merge warns about: two people in one game's line-up merged as one ("abi vienā spēlē"). The admin keeps
// one line; the source still lists two lines with two numbers, now both of one player. The next read cannot bind them
// safely and asks "who is it?" about both (and about both roster rows): no write error. Real time, the site's database. Every name is invented.

const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;
const afterCommit = () => {};
const by = { userId: TEST_ADMIN_ID, afterCommit };
const rigaDate = (time: number) => new Date(time).toLocaleDateString("sv-SE", { timeZone: "Europe/Riga" });

const played: PageGame = {
  id: "9401", date: rigaDate(Date.now() - DAY), time: "10:00", home: CLUBS.black, away: CLUBS.opponent, score: [0, 0], protocol: "/speles/game-9401/",
};
const orangeGame: PageGame = { id: "9402", date: rigaDate(Date.now() + 14 * DAY), time: "12:00", home: CLUBS.otherOpponent, away: CLUBS.orange, protocol: null };
const report: PageReport = {
  home: [{ number: 9, name: PEOPLE.striker.name }, { number: 8, name: PEOPLE.midfielder.name }],
  away: [{ number: 1, name: "Viesis Vārtnieks", goalkeeper: true }],
};
const rosterRow = (person: { name: string; lffId: string; birthdate: string }) => ({ personId: person.lffId, name: person.name, birthDate: person.birthdate });

let sync: SyncData;
let harness: Harness;
const pages: Record<string, MapPage> = {};

async function nextRun() {
  harness.clock = Math.max(harness.clock, Date.now()) + HOUR;
  let later: (() => Promise<void>) | undefined;
  const answer = await startSyncRun({ kind: "all" }, null, harness.deps, runSync, (callback) => {
    later = callback;
  });
  assert.ok("runId" in answer, JSON.stringify(answer));
  await later!();
  const run = (await runRows(db)).at(-1)!;
  assert.deepEqual([run.status, run.errorText], ["success", null]);
}

const gameId = async () => (await db.select().from(schema.gameSources).where(eq(schema.gameSources.externalId, played.id!)))[0].gameId;
const lineup = async () => (await db.select().from(schema.gameLineups).where(eq(schema.gameLineups.gameId, await gameId()))).filter((row) => row.side === "home");

before(async () => {
  await applySchema();
  await insertTestAdmin();
  const data = await insertDataset(db);
  sync = await insertSyncData(db, data, { realClock: true });
  harness = createHarness(db);
  harness.clock = Date.now();
  harness.deps.fetcher = createMapFetcher(pages);
  pages[BLACK_TEAM_URL] = lffTeamPage({ cid: CID, club: CLUBS.black, games: [played], roster: [rosterRow(PEOPLE.striker), rosterRow(PEOPLE.midfielder)] });
  pages[ORANGE_TEAM_URL] = lffTeamPage({ cid: CID, club: CLUBS.orange, games: [orangeGame], roster: [rosterRow(PEOPLE.orangePlayer)] });
  pages[protocolUrl(played.protocol!)] = lffProtocolPage({
    cid: CID, date: played.date, time: played.time!, home: played.home, away: played.away, score: played.score!, events: [], report,
  });
});

describe("merging two people of one line-up", () => {
  test("the first run writes both lines", async () => {
    await nextRun();
    assert.deepEqual((await lineup()).map((row) => row.playerId).sort(), [sync.players.striker, sync.players.midfielder].sort());
  });

  test("the merge keeps the chosen line, with the warning confirmed", async () => {
    const plan = await planPlayerMerge(sync.players.striker, sync.players.midfielder, db);
    assert.ok("ok" in plan, JSON.stringify(plan));
    assert.ok(plan.ok.warnings.some((warning) => warning.startsWith("Abi vienā spēlē")));
    const choices = Object.fromEntries(plan.ok.conflicts.map((conflict) => [`conflict:${conflict.key}`, "a"]));
    const result = await mergePlayers(sync.players.striker, formData({ mergedId: String(sync.players.midfielder), version: plan.ok.version, confirmed: "on", ...choices }), by);
    assert.ok("ok" in result, JSON.stringify(result));
    assert.deepEqual((await lineup()).map((row) => [row.playerId, row.number]), [[sync.players.striker, 9]]);
  });

  test("the next read: no error; the two source lines can no longer be bound safely and become \"who is it?\" questions", async () => {
    await nextRun();
    const open = (await proposalRows(db)).filter((row) => row.status === "open").map((row) => `${row.kind} ${row.subjectKey.replace(/\|[0-9a-f]{16}\|/, "|<name>|")}`);
    // One player now holds both source numbers: both roster rows and both line-up lines are asked about. Inside the
    // 48-hour window the protocol is replaced, its line-up lines waiting for the answers.
    assert.deepEqual(open.sort(), [
      `unknown_person who:entry:${sync.entries.black}|${PEOPLE.striker.lffId}`,
      `unknown_person who:entry:${sync.entries.black}|${PEOPLE.midfielder.lffId}`,
      ...Array(2).fill(`unknown_person who:game:${await gameId()}|lineup|main|home|<name>|0`),
    ].sort());
    assert.deepEqual(await lineup(), []);
  });
});
