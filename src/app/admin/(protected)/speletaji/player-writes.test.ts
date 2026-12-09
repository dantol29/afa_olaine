import assert from "node:assert/strict";
import { before, describe, test } from "node:test";

import { eq } from "drizzle-orm";

import * as schema from "@/db/schema";

import { filesIn, journalMark, journalSince, journalSummary, placeFile, pngFile, servedStatus } from "../../../../../test/admin-content";
import { applySchema, db } from "../../../../../test/db";
import { type Dataset, insertDataset } from "../../../../../test/dataset";
import { formData } from "../../../../../test/form";
import { addPlayerAlias, deletePlayer, deletePlayerAlias, savePlayer } from "./player-writes";

// A player's card: saves go through the write layer as the admin; a player is created and edited without any team
// (required change 13). The main photo is a shared `photos` row, so replacing or unlinking it, or deleting the player,
// leaves the roster's photo and the file in place (required change 7). A player anything refers to is not deleted.

let data: Dataset;
const afterCommit = () => {};
const SHARED_URL = "/uploads/players/paraugs-a.png";

async function player(id: number) {
  const [row] = await db.select().from(schema.players).where(eq(schema.players.id, id));
  return row;
}

/** The card form as the browser sends it for a stored player, with some fields changed. */
function card(row: typeof schema.players.$inferSelect, changes: Record<string, string | File> = {}) {
  const [year, month, day] = row.birthdate.split("-");
  return formData({
    name: row.name, birthdate: `${day}.${month}.${year}.`, adminNote: row.adminNote ?? "", nationality: row.nationality ?? "",
    number: row.number === null ? "" : String(row.number), position: row.position ?? "", status: row.status,
    ...(row.isVisible ? { isVisible: "on" } : {}), ...changes,
  });
}

async function createPlayer(name: string, fields: Record<string, string | File> = {}) {
  const result = await savePlayer(null, formData({ name, birthdate: "05.06.2013.", status: "active", isVisible: "on", ...fields }), afterCommit);
  assert.ok("ok" in result, JSON.stringify(result));
  return result.ok.id;
}

before(async () => {
  await applySchema();
  data = await insertDataset(db);
  placeFile(SHARED_URL);
});

describe("savePlayer", () => {
  test("a new player without any team: one player row journaled as the admin, birthdate stored as YYYY-MM-DD", async () => {
    const mark = await journalMark();
    const id = await createPlayer("Jānis Bezkomandas", { number: "7", position: "Pussargs", nationality: "Latvija", adminNote: "no turnīra" });
    const journal = await journalSince(mark);
    assert.deepEqual(journalSummary(journal), ["players create"]);
    assert.equal(journal[0].actor, "admin");
    const created = await player(id);
    assert.deepEqual(
      [created.birthdate, created.number, created.position, created.nationality, created.adminNote, created.status, created.isVisible],
      ["2013-06-05", 7, "Pussargs", "Latvija", "no turnīra", "active", true],
    );
    assert.equal(await db.$count(schema.teamRosters, eq(schema.teamRosters.playerId, id)), 0);
  });

  test("a player without a team is edited like any other; an unchanged save writes nothing", async () => {
    const id = await createPlayer("Roberts Labojamais");
    assert.ok("ok" in await savePlayer(id, card(await player(id), { status: "external", adminNote: "datums aptuvens" }), afterCommit));
    assert.deepEqual([(await player(id)).status, (await player(id)).adminNote], ["external", "datums aptuvens"]);
    const mark = await journalMark();
    assert.ok("ok" in await savePlayer(id, card(await player(id)), afterCommit));
    assert.deepEqual(await journalSince(mark), []);
  });

  test("name and birthdate are required; a bad number, status or position is refused; nothing is saved", async () => {
    const mark = await journalMark();
    const base = { name: "Kāds", birthdate: "01.01.2012.", status: "active" };
    assert.deepEqual(await savePlayer(null, formData({ ...base, name: " " }), afterCommit), { error: "Vārds, uzvārds ir obligāts." });
    assert.deepEqual(await savePlayer(null, formData({ ...base, birthdate: "" }), afterCommit), { error: "Dzimšanas datums ir obligāts." });
    assert.deepEqual(await savePlayer(null, formData({ ...base, birthdate: "31.02.2012." }), afterCommit), { error: "Nederīgs datums. Formāts: DD.MM.GGGG." });
    assert.deepEqual(await savePlayer(null, formData({ ...base, number: "0" }), afterCommit), { error: "Numuram jābūt pozitīvam veselam skaitlim." });
    assert.deepEqual(await savePlayer(null, formData({ ...base, status: "coach" }), afterCommit), { error: "Jāizvēlas statuss." });
    assert.deepEqual(await savePlayer(null, formData({ ...base, position: "Libero" }), afterCommit), { error: "Jāizvēlas pozīcija no saraksta." });
    assert.deepEqual(await journalSince(mark), []);
  });

  test("a stored position outside the list is kept when the card is saved", async () => {
    const id = await createPlayer("Oskars Universālais");
    await db.update(schema.players).set({ position: "Universāls" }).where(eq(schema.players.id, id));
    assert.ok("ok" in await savePlayer(id, card(await player(id), { number: "3" }), afterCommit));
    assert.deepEqual([(await player(id)).position, (await player(id)).number], ["Universāls", 3]);
  });

  test("shared photo: replacing the main photo keeps the roster's photo, and the file is still served", async () => {
    const id = data.players.namesakeOlder;
    const [roster] = await db.select().from(schema.teamRosters).where(eq(schema.teamRosters.playerId, id));
    await db.update(schema.teamRosters).set({ photoId: data.photos.shared }).where(eq(schema.teamRosters.id, roster.id));

    const mark = await journalMark();
    assert.ok("ok" in await savePlayer(id, card(await player(id), { photo: pngFile(600, 800) }), afterCommit));
    assert.deepEqual(journalSummary(await journalSince(mark)), ["photos create", "players update"]);
    assert.notEqual((await player(id)).photoId, data.photos.shared);
    assert.equal(filesIn("players").length >= 1, true);
    const [after] = await db.select().from(schema.teamRosters).where(eq(schema.teamRosters.id, roster.id));
    assert.equal(after.photoId, data.photos.shared, "the roster keeps the shared photo");
    assert.equal(await servedStatus(SHARED_URL), 200);
  });

  test("'Noņemt foto' unlinks the photo only: the row and the file stay", async () => {
    const id = await createPlayer("Fotis Noņemamais");
    await db.update(schema.players).set({ photoId: data.photos.shared }).where(eq(schema.players.id, id));
    const mark = await journalMark();
    assert.ok("ok" in await savePlayer(id, card(await player(id), { removePhoto: "on" }), afterCommit));
    const journal = await journalSince(mark);
    assert.deepEqual(journalSummary(journal), ["players update"]);
    assert.deepEqual(journal[0].after, { photo_id: null });
    assert.equal(await db.$count(schema.photos, eq(schema.photos.id, data.photos.shared)), 1);
    assert.equal(await servedStatus(SHARED_URL), 200);
  });

  test("the cache reset runs once after a committed save and never after a refusal", async () => {
    let resets = 0;
    const counting = () => { resets += 1; };
    const id = await createPlayer("Kešs Skaitītājs");
    assert.ok("ok" in await savePlayer(id, card(await player(id), { number: "11" }), counting));
    assert.equal(resets, 1);
    assert.ok("error" in await savePlayer(id, card(await player(id), { position: "Libero" }), counting));
    assert.ok("error" in await deletePlayer(data.players.goalkeeper, counting));
    assert.equal(resets, 1);
  });
});

describe("deletePlayer", () => {
  test("a player with history is refused with a message naming what refers to him; nothing changes", async () => {
    const mark = await journalMark();
    const refused = await deletePlayer(data.players.namesakeOlder, afterCommit);
    assert.ok("error" in refused);
    assert.match(refused.error, /^Spēlētāju nevar dzēst: uz to atsaucas citi ieraksti \(/);
    assert.match(refused.error, /sastāvi: 2/);
    assert.match(refused.error, /pieteikumu sastāvi: 1/);
    assert.match(refused.error, /spēļu sastāvi: 1/);
    assert.match(refused.error, /spēļu notikumi: 2/);
    assert.match(refused.error, /paslēpiet vai atzīmējiet kā bijušo/);
    assert.deepEqual(await journalSince(mark), []);
    assert.equal(await db.$count(schema.players, eq(schema.players.id, data.players.namesakeOlder)), 1);
  });

  test("'also staff' blocks the delete too", async () => {
    const id = await createPlayer("Treneris Spēlētājs");
    await db.update(schema.staff).set({ playerId: id }).where(eq(schema.staff.id, data.staff.coach));
    try {
      const refused = await deletePlayer(id, afterCommit);
      assert.ok("error" in refused);
      assert.match(refused.error, /vadība \(tas pats cilvēks\): 1/);
    } finally {
      await db.update(schema.staff).set({ playerId: null }).where(eq(schema.staff.id, data.staff.coach));
    }
  });

  test("deleting an unused player with the shared photo: player and variants journaled, the photo row and file stay", async () => {
    const id = await createPlayer("Dzēšamais Paraugs");
    await db.update(schema.players).set({ photoId: data.photos.shared }).where(eq(schema.players.id, id));
    assert.ok("ok" in await addPlayerAlias(id, formData({ kind: "name", value: "D. Paraugs" }), afterCommit));
    const mark = await journalMark();
    assert.deepEqual(await deletePlayer(id, afterCommit), { ok: null });
    assert.deepEqual(journalSummary(await journalSince(mark)), ["player_aliases delete", "players delete"]);
    assert.equal(await db.$count(schema.photos, eq(schema.photos.id, data.photos.shared)), 1);
    assert.equal(await servedStatus(SHARED_URL), 200);
    assert.deepEqual(await deletePlayer(id, afterCommit), { ok: null }, "already gone: nothing");
  });
});

describe("player variants", () => {
  test("a name variant and a source number; a number of one source belongs to one player; a wrong one is deleted", async () => {
    const first = await createPlayer("Variants Pirmais");
    const second = await createPlayer("Variants Otrais");
    const number = await addPlayerAlias(first, formData({ kind: "external_id", sourceType: "lff", value: "12345" }), afterCommit);
    assert.ok("ok" in number);
    assert.deepEqual(await addPlayerAlias(first, formData({ kind: "external_id", sourceType: "lff", value: "12345" }), afterCommit), { error: "Šāds variants jau ir." });
    assert.deepEqual(await addPlayerAlias(second, formData({ kind: "external_id", sourceType: "lff", value: "12345" }), afterCommit), {
      error: "Šis avota numurs jau piesaistīts citam spēlētājam.",
    });
    // The same number in another source type and the same name on another player are fine.
    assert.ok("ok" in await addPlayerAlias(second, formData({ kind: "external_id", sourceType: "viola", value: "12345" }), afterCommit));
    assert.ok("ok" in await addPlayerAlias(first, formData({ kind: "name", value: "V. Paraugs" }), afterCommit));
    assert.ok("ok" in await addPlayerAlias(second, formData({ kind: "name", value: "V. Paraugs" }), afterCommit));

    const mark = await journalMark();
    assert.deepEqual(await deletePlayerAlias(number.ok.id, afterCommit), { ok: null });
    assert.deepEqual(journalSummary(await journalSince(mark)), ["player_aliases delete"]);
    assert.ok("ok" in await addPlayerAlias(second, formData({ kind: "external_id", sourceType: "lff", value: "12345" }), afterCommit));
  });
});
