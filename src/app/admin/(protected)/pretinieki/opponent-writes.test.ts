import assert from "node:assert/strict";
import { before, describe, test } from "node:test";

import { eq } from "drizzle-orm";

import * as schema from "@/db/schema";
import { lastSetterOf } from "@/lib/admin-record-history";

import { parseOpponentProtocol, serializeOpponentProtocol, type OpponentProtocolData } from "@/lib/opponent-protocol";

import { pngFile } from "../../../../../test/admin-content";
import { applySchema, db, TEST_ADMIN_ID, insertTestAdmin } from "../../../../../test/db";
import { type Dataset, insertDataset } from "../../../../../test/dataset";
import { formData } from "../../../../../test/form";
import { addOpponentAlias, deleteOpponent, mergeOpponent, planOpponentMerge, saveOpponent } from "./opponent-writes";

// Pretinieki on made-up data: names unique within the sport (with their variants), a shared source number allowed
// (two squads of one club told apart by name), the merge only within the sport, and the logo's setter from the journal.

let data: Dataset;
const afterCommit = () => {};
const by = { userId: TEST_ADMIN_ID, afterCommit };

before(async () => {
  await applySchema();
  await insertTestAdmin();
  data = await insertDataset(db);
});

async function newOpponent(name: string, sportId = data.sports.football, extra: Record<string, string | File> = {}): Promise<number> {
  const result = await saveOpponent(null, formData({ name, sportId: String(sportId), ...extra }), by);
  assert.ok("ok" in result, JSON.stringify(result));
  return result.ok.id;
}

describe("opponent card", () => {
  test("a name is unique within its sport only", async () => {
    const same = await saveOpponent(null, formData({ name: "fk paraugciems", sportId: String(data.sports.football) }), by);
    assert.ok("error" in same && /Apvienot ar/.test(same.error));
    await newOpponent("FK Paraugciems", data.sports.futsal);
  });

  // What «Jauns pretinieks» of the game form relies on (speles/actions.ts createGameOpponent).
  test("a name another opponent of the sport has as a variant is refused too", async () => {
    const owner = await newOpponent("Variantu klubs");
    assert.ok("ok" in await addOpponentAlias(owner, formData({ kind: "name", value: "VK Paraugs" }), by));
    const taken = await saveOpponent(null, formData({ name: "vk paraugs", sportId: String(data.sports.football) }), by);
    assert.ok("error" in taken && /„Variantu klubs”/.test(taken.error), JSON.stringify(taken));
  });

  test("two squads of one club may share the source number", async () => {
    const first = await newOpponent("Parauga skola - 1");
    const second = await newOpponent("Parauga skola - 2");
    assert.ok("ok" in await addOpponentAlias(first, formData({ kind: "external_id", sourceType: "lff", value: "321" }), by));
    assert.ok("ok" in await addOpponentAlias(second, formData({ kind: "external_id", sourceType: "lff", value: "321" }), by));
    const sameName = await addOpponentAlias(second, formData({ kind: "name", value: "Parauga skola - 1" }), by);
    assert.ok("error" in sameName);
  });

  test("the logo upload is marked as set by the admin; removing it keeps the photo row", async () => {
    const id = await newOpponent("Logo klubs", data.sports.football, { logo: pngFile(200, 200) });
    assert.equal(await lastSetterOf(schema.opponents, id, "logo_photo_id"), "admin");
    const [withLogo] = await db.select().from(schema.opponents).where(eq(schema.opponents.id, id));
    await saveOpponent(id, formData({ name: "Logo klubs", removeLogo: "on" }), by);
    const [without] = await db.select().from(schema.opponents).where(eq(schema.opponents.id, id));
    assert.equal(without.logoPhotoId, null);
    assert.equal(await db.$count(schema.photos, eq(schema.photos.id, withLogo.logoPhotoId!)), 1);
  });

  test("a rename keeps the old name as a variant; a change of case does not", async () => {
    const id = await newOpponent("Vecais klubs");
    const variants = async () => (await db.select().from(schema.opponentAliases).where(eq(schema.opponentAliases.ownerId, id))).map((row) => row.value);
    assert.ok("ok" in await saveOpponent(id, formData({ name: "VECAIS KLUBS" }), by));
    assert.deepEqual(await variants(), []);
    assert.ok("ok" in await saveOpponent(id, formData({ name: "Jaunais klubs" }), by));
    assert.deepEqual(await variants(), ["VECAIS KLUBS"]);
  });

  test("an opponent with games is not deleted", async () => {
    const result = await deleteOpponent(data.opponents.paraugciems, by);
    assert.ok("error" in result && /spēles: 1/.test(result.error));
  });
});

describe("Apvienot ar…", () => {
  test("only within the sport", async () => {
    const futsalOne = await newOpponent("Zāles klubs", data.sports.futsal);
    const plan = await planOpponentMerge(futsalOne, data.opponents.paraugciems, db);
    assert.ok("error" in plan && /viena sporta veida/.test(plan.error));
  });

  test("moves games and variants; the target without a logo takes the merged one's", async () => {
    const duplicate = await newOpponent("Paraugciema FK", data.sports.football, { logo: pngFile(120, 120) });
    const [duplicateRow] = await db.select().from(schema.opponents).where(eq(schema.opponents.id, duplicate));
    await db.update(schema.games).set({ awayOpponentId: duplicate }).where(eq(schema.games.id, data.games.homeWin));

    const plan = await planOpponentMerge(duplicate, data.opponents.paraugciems, db);
    assert.ok("ok" in plan);
    assert.equal(plan.ok.games, 1);
    const result = await mergeOpponent(duplicate, formData({ targetId: String(data.opponents.paraugciems), version: plan.ok.version }), by);
    assert.ok("ok" in result, JSON.stringify(result));

    const [game] = await db.select().from(schema.games).where(eq(schema.games.id, data.games.homeWin));
    assert.equal(game.awayOpponentId, data.opponents.paraugciems);
    const [target] = await db.select().from(schema.opponents).where(eq(schema.opponents.id, data.opponents.paraugciems));
    assert.equal(target.logoPhotoId, duplicateRow.logoPhotoId);
    const aliases = await db.select().from(schema.opponentAliases).where(eq(schema.opponentAliases.ownerId, target.id));
    assert.deepEqual(aliases.map((alias) => alias.value), ["Paraugciema FK"]);
    assert.equal(await db.$count(schema.opponents, eq(schema.opponents.id, duplicate)), 0);
  });

  test("the stored line-up of the merged opponent follows the game to the target", async () => {
    const duplicate = await newOpponent("Sastāva FK");
    await db.update(schema.games).set({ awayOpponentId: duplicate }).where(eq(schema.games.id, data.games.homeWin));
    const [source] = await db.select().from(schema.sources).limit(1);
    const sourceId = source?.id ?? (await db.insert(schema.sources).values({ type: "lff", entryId: data.entries.first, createdAt: 1 }).returning())[0].id;
    const [link] = await db.insert(schema.gameSources).values({ gameId: data.games.homeWin, sourceId, externalId: "91", lastSeenAt: 1, createdAt: 1 }).returning();
    const stored: OpponentProtocolData = { version: 1, opponentId: duplicate, externalId: "91", url: "u", players: [], coaches: [] };
    await db.insert(schema.opponentProtocols).values({ gameSourceId: link.id, data: serializeOpponentProtocol(stored), triedAt: 2, readAt: 2, createdAt: 2 });

    // A record still speaking about a third opponent (the game was changed by hand) stays as it is.
    const [another] = await db.insert(schema.sources).values({ type: "viola", entryId: data.entries.first, createdAt: 1 }).returning();
    const [second] = await db.insert(schema.gameSources).values({ gameId: data.games.homeWin, sourceId: another.id, externalId: "92", lastSeenAt: 1, createdAt: 1 }).returning();
    const third = serializeOpponentProtocol({ ...stored, opponentId: duplicate + 100, externalId: "92" });
    await db.insert(schema.opponentProtocols).values({ gameSourceId: second.id, data: third, triedAt: 2, readAt: 2, createdAt: 2 });

    const plan = await planOpponentMerge(duplicate, data.opponents.paraugciems, db);
    assert.ok("ok" in plan);
    const result = await mergeOpponent(duplicate, formData({ targetId: String(data.opponents.paraugciems), version: plan.ok.version }), by);
    assert.ok("ok" in result, JSON.stringify(result));
    const [row, other] = await db.select().from(schema.opponentProtocols).orderBy(schema.opponentProtocols.id);
    assert.equal(other.data, third);
    assert.deepEqual(parseOpponentProtocol(row.data), { ...stored, opponentId: data.opponents.paraugciems });
    assert.deepEqual([row.triedAt, row.readAt], [2, 2]);
    assert.equal(await db.$count(schema.auditLog, eq(schema.auditLog.tableName, "opponent_protocols")), 0);
  });
});
