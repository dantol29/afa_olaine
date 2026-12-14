import assert from "node:assert/strict";
import { before, describe, test } from "node:test";

import { eq } from "drizzle-orm";

import * as schema from "@/db/schema";
import { loadAttention } from "@/lib/admin-attention";

import { journalMark, journalSince } from "../../../../../test/admin-content";
import { applySchema, db, TEST_ADMIN_ID, insertTestAdmin } from "../../../../../test/db";
import { type Dataset, insertDataset } from "../../../../../test/dataset";
import { formData } from "../../../../../test/form";
import { saveQuickScore } from "./game-writes";

// The quick score entry of the admin home: the score of a played game without one, saved by the admin and logged as
// such, nothing else of the game touched; a half or a wrong score and a game that already has a score are refused.

let data: Dataset;
let resets = 0;
const afterCommit = () => { resets += 1; };
const by = { userId: TEST_ADMIN_ID, afterCommit };
const AFTER_ALL = Date.UTC(2027, 0, 1, 12);

before(async () => {
  await applySchema();
  await insertTestAdmin();
  data = await insertDataset(db);
});

describe("quick score", () => {
  test("saves both numbers under the admin, logs only the score and takes the game off the home's list", async () => {
    assert.ok((await loadAttention(AFTER_ALL)).gamesWithoutScore.some((game) => game.id === data.games.derby));
    const mark = await journalMark();
    const result = await saveQuickScore(data.games.derby, formData({ homeScore: "3", awayScore: "1" }), by);
    assert.deepEqual(result, { ok: null });
    assert.equal(resets, 1, "the caches are reset after the commit");

    const [game] = await db.select().from(schema.games).where(eq(schema.games.id, data.games.derby));
    assert.deepEqual([game.homeScore, game.awayScore, game.startTime], [3, 1, "10:00"]);
    assert.deepEqual(await journalSince(mark), [{
      actor: "admin", table: "games", action: "update", key: String(data.games.derby),
      before: { home_score: null, away_score: null }, after: { home_score: 3, away_score: 1 },
    }]);
    assert.ok(!(await loadAttention(AFTER_ALL)).gamesWithoutScore.some((row) => row.id === data.games.derby));
  });

  test("a game that already has a score is refused and stays as it is", async () => {
    const mark = await journalMark();
    assert.deepEqual(await saveQuickScore(data.games.derby, formData({ homeScore: "0", awayScore: "0" }), by), {
      error: "Spēlei jau ir rezultāts. Atveriet spēli, lai to labotu.",
    });
    assert.deepEqual(await journalSince(mark), []);
  });

  test("one number, a negative or a text is refused", async () => {
    const [game] = await db.insert(schema.games).values({
      homeEntryId: data.entries.first, awayOpponentId: data.opponents.paraugciems, venueId: data.venues.stadium,
      date: "2026-05-30", startTime: "15:00", createdAt: 1,
    }).returning();
    const mark = await journalMark();
    assert.deepEqual(await saveQuickScore(game.id, formData({ homeScore: "2", awayScore: "" }), by), { error: "Norādiet abu pušu rezultātu." });
    assert.match((await saveQuickScore(game.id, formData({ homeScore: "-1", awayScore: "0" }), by) as { error: string }).error, /veselam skaitlim/);
    assert.match((await saveQuickScore(game.id, formData({ homeScore: "x", awayScore: "0" }), by) as { error: string }).error, /veselam skaitlim/);
    assert.deepEqual(await journalSince(mark), []);
  });

  test("a cancelled game and a game that has not started are refused", async () => {
    const base = { homeEntryId: data.entries.first, awayOpponentId: data.opponents.paraugciems, venueId: data.venues.stadium, startTime: "15:00", createdAt: 1 };
    const [cancelled] = await db.insert(schema.games).values({ ...base, date: "2026-05-31", status: "cancelled" }).returning();
    const [upcoming] = await db.insert(schema.games).values({ ...base, date: "2026-12-31" }).returning();
    const mark = await journalMark();
    const now = Date.UTC(2026, 5, 1);
    for (const game of [cancelled, upcoming]) {
      assert.match((await saveQuickScore(game.id, formData({ homeScore: "1", awayScore: "0" }), by, now) as { error: string }).error, /tikai notikušai spēlei/);
    }
    assert.deepEqual(await journalSince(mark), []);
  });
});
