import assert from "node:assert/strict";
import { eq } from "drizzle-orm";
import { before, describe, test } from "node:test";

import * as schema from "@/db/schema";
import { countText } from "@/components/admin/count-label";
import { countUrgentAttention, loadAttention } from "@/lib/admin-attention";
import { countDefaultGames, loadGameList } from "@/lib/admin-games-data";
import { lastLoadFailed, loadMenuCounts } from "@/lib/admin-menu-counts";
import { countIeladeTabs, countOpenProposals, loadQuestionBoard, loadSuggestionBoard } from "@/lib/admin-sync-data";
import { insertDataset } from "../../test/dataset";
import { applySchema, db } from "../../test/db";
import { insertSyncData, type SyncData } from "../../test/sync-database";

// The numbers the admin shows must be the numbers of the screens they point at. Names are invented.

let sync: SyncData;
const now = Date.parse("2026-06-15T12:00:00Z");

before(async () => {
  await applySchema();
  const data = await insertDataset(db);
  sync = await insertSyncData(db, data);
});

async function question(sourceId: number, subjectKey: string, kind = "unknown_opponent", status: "open" | "rejected" = "open") {
  await db.insert(schema.syncProposals).values({ sourceId, subjectKey, kind, status, message: "?", lastSeenAt: now, createdAt: now });
}

async function run(sourceId: number | null, status: "success" | "partial" | "error" | "running", errorText: string | null = null) {
  await db.insert(schema.syncRuns).values({ sourceId, status, errorText, startedAt: now, finishedAt: status === "running" ? null : now, createdAt: now });
}

describe("open questions and suggestions", () => {
  test("counted as the cards listed: one subject of two connections is one, a turned-off connection is silent", async () => {
    const { black, orange } = sync.sources;
    await question(black, "opponent:same");
    await question(orange, "opponent:same");
    await question(orange, "opponent:only-orange");
    await question(black, "opponent:closed", "unknown_opponent", "rejected");

    const both = await countOpenProposals();
    assert.equal(both.questions, 2);
    assert.equal(both.questions, (await loadQuestionBoard()).cards.length);
    assert.equal(both.suggestions, (await loadSuggestionBoard()).cards.length);

    await db.update(schema.sources).set({ isEnabled: false }).where(eq(schema.sources.id, orange));
    const one = await countOpenProposals();
    assert.equal(one.questions, 1);
    assert.equal(one.questions, (await loadQuestionBoard()).cards.length);
    await db.update(schema.sources).set({ isEnabled: true }).where(eq(schema.sources.id, orange));
  });
});

describe("the left menu", () => {
  test("the number of games is the number the Spēles screen opens with", async () => {
    const list = await loadGameList({ teamId: null, championshipId: null, from: null, to: null, status: null, showAll: false, scoreless: false, opponentId: null, venueId: null });
    assert.equal(list.isTruncated, false);
    assert.ok(list.rows.length > 0);
    assert.equal(await countDefaultGames(), list.rows.length);
  });

  test("the number at Sākums is the home's warnings and games without a score, not its hints", async () => {
    const home = await loadAttention(now);
    const expected = home.warnings.reduce((sum, group) => sum + group.items.length + group.hiddenCount, 0)
      + home.gamesWithoutScore.length + home.hiddenScorelessCount;
    assert.ok(expected > 0);
    assert.equal(await countUrgentAttention(now), expected);
  });

  test("the numbers of the list screens", async () => {
    const counts = await loadMenuCounts(now);
    assert.equal(counts.lists.speletaji, await db.$count(schema.players));
    assert.equal(counts.lists.komandas, await db.$count(schema.teams, eq(schema.teams.isActive, true)));
    assert.equal(counts.lists.cempionati, await db.$count(schema.championships));
    assert.equal(counts.lists["club-pages"], await db.$count(schema.clubPages));
    assert.equal(counts.areGamesCapped, false);
  });

  test("the Ielāde tabs count the runs, not their connection rows", async () => {
    await db.delete(schema.syncRuns);
    await run(null, "success");
    await run(sync.sources.black, "success");
    assert.equal((await countIeladeTabs(now)).runs, 1);
  });

  test("the failure mark follows the last finished run of the automatic connections", async () => {
    const { black, orange } = sync.sources;
    await db.update(schema.sources).set({ isScheduled: true }).where(eq(schema.sources.id, black));
    await db.update(schema.sources).set({ isScheduled: false }).where(eq(schema.sources.id, orange));
    await db.delete(schema.syncRuns);
    assert.equal(await lastLoadFailed(), false);

    await run(black, "error");
    assert.equal(await lastLoadFailed(), true);
    await run(black, "running");
    assert.equal(await lastLoadFailed(), true, "a run still going says nothing yet");
    await run(black, "success");
    assert.equal(await lastLoadFailed(), false);
    await run(black, "partial");
    assert.equal(await lastLoadFailed(), true);
    await run(black, "success");
    await run(orange, "error");
    assert.equal(await lastLoadFailed(), false, "a connection loaded by hand only");
    await run(null, "error", "the run broke");
    assert.equal(await lastLoadFailed(), true, "the run broke as a whole");
  });
});

describe("how a number is written", () => {
  test("plain, capped, and part of a whole", () => {
    assert.equal(countText(0), "0");
    assert.equal(countText(300, { isCapped: true }), "300+");
    assert.equal(countText(3, { total: 25 }), "3 no 25");
    assert.equal(countText(25, { total: 25 }), "25");
  });
});
