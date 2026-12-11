import assert from "node:assert/strict";
import { before, describe, test } from "node:test";

import * as schema from "@/db/schema";
import { GET } from "@/app/kalendars/komanda/[file]/route";
import { createMapFetcher, type MapPage } from "@/lib/sync/fetch";
import { runSync } from "@/lib/sync/pipeline";
import { createHarness } from "@/lib/sync/run/run-test-support";
import { startSyncRun } from "@/lib/sync/run/start";
import { insertDataset, type Dataset } from "../../../test/dataset";
import { applySchema, db } from "../../../test/db";
import { BLACK_TEAM_URL, CID, CLUBS, insertSyncData, ORANGE_TEAM_URL, type SyncData } from "../../../test/sync-database";
import { lffProtocolPage, lffTeamPage, type PageGame } from "../../../test/sync-pages";

// Requirement 3 with a pulled game: after a run the team's calendar feed has the game the sync created, and the run
// asked for exactly one cache reset at its end. Runs on the site's own (in-memory) database, which the calendar route
// reads; the game's date is set from the real clock, because the feed only reaches a month back and a year ahead.

const MS_PER_DAY = 24 * 60 * 60 * 1000;
let data: Dataset;
let sync: SyncData;

before(async () => {
  await applySchema();
  data = await insertDataset(db);
  sync = await insertSyncData(db, data);
  await db.insert(schema.entryTeams).values({ entryId: sync.entries.black, teamId: data.teams.footballU15 });
});

describe("a pulled game on the public side", () => {
  test("is in the team's .ics feed after the run, and the caches are reset once", async () => {
    const date = new Date(Date.now() + 10 * MS_PER_DAY).toISOString().slice(0, 10);
    const game: PageGame = { id: "9100", date, time: "15:00", home: CLUBS.black, away: CLUBS.opponent, protocol: "/speles/game-9100/" };
    const pages: Record<string, MapPage> = {
      [BLACK_TEAM_URL]: lffTeamPage({ cid: CID, club: CLUBS.black, games: [game] }),
      [ORANGE_TEAM_URL]: { status: 503 },
      "https://lff.lv/speles/game-9100/": lffProtocolPage({ cid: CID, date, time: "15:00", home: CLUBS.black, away: CLUBS.opponent, score: null, events: [], referees: [] }),
    };
    const harness = createHarness(db);
    harness.clock = Date.now();
    harness.deps.fetcher = createMapFetcher(pages);

    let later: (() => Promise<void>) | undefined;
    const answer = await startSyncRun({ kind: "all" }, null, harness.deps, runSync, (callback) => {
      later = callback;
    });
    assert.ok("runId" in answer);
    assert.equal(harness.resets, 0, "nothing reset before the work");
    await later!();
    assert.equal(harness.resets, 1);

    const [created] = (await db.select().from(schema.games)).filter((row) => row.date === date);
    assert.ok(created, "the game was created");
    const response = await GET(new Request("http://localhost"), { params: Promise.resolve({ file: `${data.teams.footballU15}.ics` }) });
    const feed = await response.text();
    assert.ok(feed.includes(`UID:game-${created.id}@localhost`), "the pulled game is in the feed");
  });
});
