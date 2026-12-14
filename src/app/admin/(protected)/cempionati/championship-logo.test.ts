import assert from "node:assert/strict";
import { eq } from "drizzle-orm";
import { before, test } from "node:test";

import { championships, photos } from "@/db/schema";
import { loadLeagueLogoChoices } from "@/lib/admin-sports-data";
import { insertDataset } from "../../../../../test/dataset";
import { applySchema, db, insertTestAdmin, TEST_ADMIN_ID } from "../../../../../test/db";
import { saveChampionship } from "./championship-writes";

// A league logo already stored is linked to a championship as it is: the same row and file, no second copy.

before(async () => {
  await applySchema();
  await insertDataset(db);
  await insertTestAdmin();
});

const by = { userId: TEST_ADMIN_ID, afterCommit: () => {} };

async function form(championshipId: number, existingLogoId: number) {
  const [row] = await db.select().from(championships).where(eq(championships.id, championshipId));
  const data = new FormData();
  data.set("name", row.name);
  data.set("seasonId", String(row.seasonId));
  data.set("existingLogoId", String(existingLogoId));
  return data;
}

test("an unused league logo is offered and linked; a photo from elsewhere is refused", async () => {
  const photo = async (url: string) => (await db.insert(photos).values({ url, width: 351, height: 181, createdAt: Date.now() }).returning())[0];
  const emblem = await photo("/uploads/leagues/old-emblem.png");
  const portrait = await photo("/uploads/players/portrait.png");
  const [championship] = await db.select().from(championships).limit(1);

  const offered = await loadLeagueLogoChoices();
  assert.deepEqual(offered.find((choice) => choice.id === emblem.id)?.usedBy, []);
  assert.ok(!offered.some((choice) => choice.id === portrait.id));

  const refused = await saveChampionship(championship.id, await form(championship.id, portrait.id), by);
  assert.ok("error" in refused);

  const saved = await saveChampionship(championship.id, await form(championship.id, emblem.id), by);
  assert.ok("ok" in saved, JSON.stringify(saved));
  const [after] = await db.select().from(championships).where(eq(championships.id, championship.id));
  assert.equal(after.logoPhotoId, emblem.id);
  assert.equal((await loadLeagueLogoChoices()).find((choice) => choice.id === emblem.id)?.usedBy.length, 1);
});
