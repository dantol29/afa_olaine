import assert from "node:assert/strict";
import { before, describe, test } from "node:test";

import { and, eq } from "drizzle-orm";

import * as schema from "@/db/schema";

import { journalMark, journalSince, journalSummary, placeFile, pngFile, servedStatus } from "../../../../../test/admin-content";
import { applySchema, db } from "../../../../../test/db";
import { type Dataset, insertDataset } from "../../../../../test/dataset";
import { formData } from "../../../../../test/form";
import { savePlayer } from "../speletaji/player-writes";
import { copyRoster, placeTickedRows } from "./roster-writes";
import { addNewRosterPlayer, addRosterPlayer, removeRosterRow, saveRosterRow } from "../../../../../test/admin-rows";

// Komandas → Sastāvs: one row per player, team and season, the season always of the team's sport. Group actions
// (move, copy) add rows without number, position and photo, clear "aizgājis" of a returning player and leave other
// existing rows alone. Removing a row or replacing its photo leaves the shared photo and its file (required change 7).

let data: Dataset;
const afterCommit = () => {};
const SHARED_URL = "/uploads/players/paraugs-a.png";
const CREATED_AT = Date.UTC(2026, 0, 1);

async function createPlayer(name: string, values: Partial<typeof schema.players.$inferInsert> = {}) {
  const [row] = await db.insert(schema.players)
    .values({ name, birthdate: "2012-04-04", status: "active", isVisible: true, createdAt: CREATED_AT, ...values })
    .returning();
  return row.id;
}

async function createTeam(name: string, sportId = data.sports.football) {
  const [row] = await db.insert(schema.teams).values({ sportId, name, gender: "male", createdAt: CREATED_AT }).returning();
  return row.id;
}

async function rowOf(playerId: number, teamId: number, seasonId: number) {
  const [row] = await db.select().from(schema.teamRosters).where(and(
    eq(schema.teamRosters.playerId, playerId), eq(schema.teamRosters.teamId, teamId), eq(schema.teamRosters.seasonId, seasonId),
  ));
  return row;
}

function rowForm(row: typeof schema.teamRosters.$inferSelect, changes: Record<string, string | File> = {}) {
  return formData({
    number: row.number === null ? "" : String(row.number), position: row.position ?? "",
    ...(row.hasLeft ? { hasLeft: "on" } : {}), ...changes,
  });
}

before(async () => {
  await applySchema();
  data = await insertDataset(db);
  placeFile(SHARED_URL);
});

describe("adding players", () => {
  test("an existing player without a team joins the roster; the same player again is refused; one who left comes back", async () => {
    const playerId = await createPlayer("Pievienojamais Spēlētājs");
    const { footballU15 } = data.teams;
    const mark = await journalMark();
    assert.deepEqual(await addRosterPlayer(footballU15, data.seasons.football, playerId, afterCommit), { ok: { placement: "added" } });
    const journal = await journalSince(mark);
    assert.deepEqual(journalSummary(journal), ["team_rosters create"]);
    assert.equal(journal[0].actor, "admin");

    assert.deepEqual(await addRosterPlayer(footballU15, data.seasons.football, playerId, afterCommit), {
      error: "Šis spēlētājs jau ir šīs komandas sastāvā šajā sezonā.",
    });
    const row = await rowOf(playerId, footballU15, data.seasons.football);
    assert.ok("ok" in await saveRosterRow(row.id, rowForm(row, { hasLeft: "on" }), afterCommit));
    assert.deepEqual(await addRosterPlayer(footballU15, data.seasons.football, playerId, afterCommit), { ok: { placement: "returned" } });
    assert.equal((await rowOf(playerId, footballU15, data.seasons.football)).hasLeft, false);
    assert.equal(await db.$count(schema.teamRosters, eq(schema.teamRosters.playerId, playerId)), 1);
  });

  test("a season of another sport is refused for every roster write; nothing is saved", async () => {
    const playerId = await createPlayer("Cita Sporta Sezona");
    const mark = await journalMark();
    const refusal = { error: "Sezonai jābūt komandas sporta veida sezonai." };
    assert.deepEqual(await addRosterPlayer(data.teams.footballU15, data.seasons.futsal, playerId, afterCommit), refusal);
    assert.deepEqual(await addNewRosterPlayer(data.teams.footballU15, data.seasons.futsal, formData({
      name: "Jauns", birthdate: "01.02.2013.", status: "active", isVisible: "on",
    }), afterCommit), refusal);
    assert.deepEqual(await copyRoster(data.teams.futsalU15, data.seasons.football, formData({
      sourceTeamId: String(data.teams.footballU15), sourceSeasonId: String(data.seasons.football),
    }), afterCommit), refusal);
    assert.deepEqual(await journalSince(mark), []);
  });

  test("a new player typed in the roster: player and row in one write; name and birthdate are required", async () => {
    const mark = await journalMark();
    const result = await addNewRosterPlayer(data.teams.futsalU15, data.seasons.futsal, formData({
      name: "Jaunais Futzālists", birthdate: "09.09.2013.", status: "active", isVisible: "on",
    }), afterCommit);
    assert.ok("ok" in result);
    assert.deepEqual(journalSummary(await journalSince(mark)), ["players create", "team_rosters create"]);
    const row = await rowOf(result.ok.playerId, data.teams.futsalU15, data.seasons.futsal);
    assert.deepEqual([row.number, row.position, row.photoId, row.hasLeft], [null, null, null, false]);

    const before = await journalMark();
    assert.deepEqual(await addNewRosterPlayer(data.teams.futsalU15, data.seasons.futsal, formData({
      name: "Bez datuma", birthdate: "", status: "active",
    }), afterCommit), { error: "Dzimšanas datums ir obligāts." });
    assert.deepEqual(await journalSince(before), []);
  });
});

describe("a roster row", () => {
  test("number, position, 'aizgājis' and a futsal row of its own: saved on the row only, the profile stays", async () => {
    const row = await rowOf(data.players.namesakeOlder, data.teams.futsalU15, data.seasons.futsal);
    const mark = await journalMark();
    assert.ok("ok" in await saveRosterRow(row.id, rowForm(row, { number: "", position: "Aizsargs" }), afterCommit));
    const journal = await journalSince(mark);
    assert.deepEqual(journalSummary(journal), ["team_rosters update"]);
    assert.deepEqual(journal[0].after, { number: null, position: "Aizsargs", player_id: data.players.namesakeOlder, team_id: data.teams.futsalU15 }, "the row names its player and team, for their Vēsture");
    const [player] = await db.select().from(schema.players).where(eq(schema.players.id, data.players.namesakeOlder));
    assert.deepEqual([player.number, player.position], [9, "Uzbrucējs"], "the main number and position are not touched");
    assert.deepEqual(await saveRosterRow(row.id, rowForm(row, { position: "Libero" }), afterCommit), { error: "Jāizvēlas pozīcija no saraksta." });
  });

  test("the profile's own position may be saved even when it is not one of the list ('ņemt no profila' fills it in)", async () => {
    const playerId = await createPlayer("Profila Ņēmējs", { number: 14, position: "Libero" });
    assert.ok("ok" in await addRosterPlayer(data.teams.main, data.seasons.football, playerId, afterCommit));
    const row = await rowOf(playerId, data.teams.main, data.seasons.football);
    assert.ok("ok" in await saveRosterRow(row.id, rowForm(row, { number: "14", position: "Libero" }), afterCommit));
    const saved = await rowOf(playerId, data.teams.main, data.seasons.football);
    assert.deepEqual([saved.number, saved.position], [14, "Libero"]);
    assert.deepEqual(await saveRosterRow(row.id, rowForm(saved, { position: "Saspēles vadītājs" }), afterCommit), { error: "Jāizvēlas pozīcija no saraksta." });
  });

  test("shared photo: replacing the roster photo keeps the player's main photo, and the file is still served", async () => {
    const row = await rowOf(data.players.namesakeOlder, data.teams.footballU15, data.seasons.football);
    await db.update(schema.teamRosters).set({ photoId: data.photos.shared }).where(eq(schema.teamRosters.id, row.id));
    await db.update(schema.players).set({ photoId: data.photos.shared }).where(eq(schema.players.id, data.players.namesakeOlder));
    const current = await rowOf(data.players.namesakeOlder, data.teams.footballU15, data.seasons.football);
    const mark = await journalMark();
    assert.ok("ok" in await saveRosterRow(row.id, rowForm(current, { photo: pngFile(600, 800) }), afterCommit));
    assert.deepEqual(journalSummary(await journalSince(mark)), ["photos create", "team_rosters update"]);
    assert.notEqual((await rowOf(data.players.namesakeOlder, data.teams.footballU15, data.seasons.football)).photoId, data.photos.shared);
    const [player] = await db.select().from(schema.players).where(eq(schema.players.id, data.players.namesakeOlder));
    assert.equal(player.photoId, data.photos.shared, "the player keeps the shared photo");
    assert.equal(await servedStatus(SHARED_URL), 200);
  });

  test("removing a row with the shared photo: the player stays without that team, the photo row and file stay", async () => {
    const playerId = await createPlayer("Noņemamā Rinda");
    assert.ok("ok" in await addRosterPlayer(data.teams.footballU15, data.seasons.football, playerId, afterCommit));
    const row = await rowOf(playerId, data.teams.footballU15, data.seasons.football);
    await db.update(schema.teamRosters).set({ photoId: data.photos.shared }).where(eq(schema.teamRosters.id, row.id));
    const mark = await journalMark();
    assert.deepEqual(await removeRosterRow(row.id, afterCommit), { ok: null });
    assert.deepEqual(journalSummary(await journalSince(mark)), ["team_rosters delete"]);
    assert.equal(await db.$count(schema.players, eq(schema.players.id, playerId)), 1);
    assert.equal(await db.$count(schema.photos, eq(schema.photos.id, data.photos.shared)), 1);
    assert.equal(await servedStatus(SHARED_URL), 200);
  });
});

describe("group actions", () => {
  test("'Pārcelt atzīmētos uz…' inside the season: old rows get 'aizgājis', new rows are empty, a returning player is back", async () => {
    const u17 = await createTeam("U17 pārcelšanai");
    const mover = await createPlayer("Pārceļamais Viens", { number: 8, position: "Pussargs" });
    const returning = await createPlayer("Pārceļamais Atgriežas");
    const already = await createPlayer("Pārceļamais Jau Ir");
    const season = data.seasons.football;
    for (const id of [mover, returning, already]) assert.ok("ok" in await addRosterPlayer(data.teams.footballU15, season, id, afterCommit));
    await saveRosterRow((await rowOf(mover, data.teams.footballU15, season)).id, rowForm(await rowOf(mover, data.teams.footballU15, season), { number: "8" }), afterCommit);
    assert.ok("ok" in await addRosterPlayer(u17, season, returning, afterCommit));
    assert.ok("ok" in await addRosterPlayer(u17, season, already, afterCommit));
    const returningRow = await rowOf(returning, u17, season);
    assert.ok("ok" in await saveRosterRow(returningRow.id, rowForm(returningRow, { number: "5", hasLeft: "on" }), afterCommit));

    const rowIds = await Promise.all([mover, returning, already].map(async (id) => String((await rowOf(id, data.teams.footballU15, season)).id)));
    const result = await placeTickedRows(data.teams.footballU15, season, formData({ rowIds, targetTeamId: String(u17) }), afterCommit);
    assert.deepEqual(result, { ok: { added: 1, returned: 1, already: 1 } });

    for (const id of [mover, returning, already]) assert.equal((await rowOf(id, data.teams.footballU15, season)).hasLeft, true);
    const moved = await rowOf(mover, u17, season);
    assert.deepEqual([moved.number, moved.position, moved.photoId, moved.hasLeft], [null, null, null, false]);
    const back = await rowOf(returning, u17, season);
    assert.deepEqual([back.number, back.hasLeft], [5, false], "the returning player keeps his row and number");
  });

  test("moving to a team of another sport or rows of another roster is refused; nothing changes", async () => {
    const row = await rowOf(data.players.goalkeeper, data.teams.footballU15, data.seasons.football);
    const mark = await journalMark();
    assert.deepEqual(await placeTickedRows(data.teams.footballU15, data.seasons.football, formData({
      rowIds: [String(row.id)], targetTeamId: String(data.teams.futsalU15),
    }), afterCommit), { error: "Pārcelt var tikai uz tā paša sporta veida komandu šajā sezonā." });
    assert.deepEqual(await placeTickedRows(data.teams.main, data.seasons.football, formData({
      rowIds: [String(row.id)], targetTeamId: String(data.teams.footballU15),
    }), afterCommit), { error: "Atzīmētās rindas vairs nav šajā sastāvā. Atjaunojiet lapu." });
    assert.deepEqual(await placeTickedRows(data.teams.footballU15, data.seasons.football, formData({ targetTeamId: String(data.teams.main) }), afterCommit), {
      error: "Atzīmējiet vismaz vienu spēlētāju.",
    });
    assert.deepEqual(await journalSince(mark), []);
  });

  test("'Pievienot' keeps the player here and adds an empty row in the other team, also of another sport's current season", async () => {
    const season = data.seasons.football;
    const player = await createPlayer("Pievienojamais Spēlētājs");
    const here = await createTeam("U17 pievienošanai no");
    const there = await createTeam("U17 pievienošanai uz");
    assert.ok("ok" in await addRosterPlayer(here, season, player, afterCommit));
    const row = await rowOf(player, here, season);
    assert.ok("ok" in await saveRosterRow(row.id, rowForm(row, { number: "8" }), afterCommit));
    const add = (targetTeamId: number) => placeTickedRows(here, season, formData({ rowIds: [String(row.id)], targetTeamId: String(targetTeamId), keep: "on" }), afterCommit);

    assert.deepEqual(await add(there), { ok: { added: 1, returned: 0, already: 0 } });
    assert.deepEqual(await add(data.teams.futsalU15), { ok: { added: 1, returned: 0, already: 0 } });
    assert.deepEqual(await add(there), { ok: { added: 0, returned: 0, already: 1 } });
    const kept = await rowOf(player, here, season);
    assert.deepEqual([kept.hasLeft, kept.number], [false, 8]);
    for (const added of [await rowOf(player, there, season), await rowOf(player, data.teams.futsalU15, data.seasons.futsal)]) {
      assert.deepEqual([added.number, added.position, added.photoId, added.hasLeft], [null, null, null, false]);
    }

    const [futsal] = await db.select().from(schema.sports).where(eq(schema.sports.id, data.sports.futsal));
    await db.update(schema.sports).set({ currentSeasonId: null }).where(eq(schema.sports.id, futsal.id));
    const refused = await add(data.teams.futsalU15);
    assert.ok("error" in refused && /nav pašreizējās sezonas/.test(refused.error), JSON.stringify(refused));
    await db.update(schema.sports).set({ currentSeasonId: futsal.currentSeasonId }).where(eq(schema.sports.id, futsal.id));
  });

  test("'Kopēt sastāvu no…' another sport's team: empty new rows, players who left stay behind, existing rows untouched", async () => {
    const futsalTeam = await createTeam("U17 futzāls kopijai", data.sports.futsal);
    const stays = await createPlayer("Kopējamais Paliek");
    const leaver = await createPlayer("Kopējamais Aizgājis");
    const source = await createTeam("U17 kopēšanas avots");
    for (const id of [stays, leaver]) assert.ok("ok" in await addRosterPlayer(source, data.seasons.football, id, afterCommit));
    const leaverRow = await rowOf(leaver, source, data.seasons.football);
    assert.ok("ok" in await saveRosterRow(leaverRow.id, rowForm(leaverRow, { hasLeft: "on" }), afterCommit));
    const stayRow = await rowOf(stays, source, data.seasons.football);
    assert.ok("ok" in await saveRosterRow(stayRow.id, rowForm(stayRow, { number: "10", position: "Pussargs" }), afterCommit));

    const copy = () => copyRoster(futsalTeam, data.seasons.futsal, formData({
      sourceTeamId: String(source), sourceSeasonId: String(data.seasons.football),
    }), afterCommit);
    assert.deepEqual(await copy(), { ok: { added: 1, returned: 0, already: 0 } });
    const copied = await rowOf(stays, futsalTeam, data.seasons.futsal);
    assert.deepEqual([copied.number, copied.position, copied.photoId], [null, null, null]);
    assert.equal(await rowOf(leaver, futsalTeam, data.seasons.futsal), undefined);

    const filled = await rowOf(stays, futsalTeam, data.seasons.futsal);
    assert.ok("ok" in await saveRosterRow(filled.id, rowForm(filled, { number: "3" }), afterCommit));
    const mark = await journalMark();
    assert.deepEqual(await copy(), { ok: { added: 0, returned: 0, already: 1 } });
    assert.deepEqual(await journalSince(mark), [], "an existing row is not touched");
    assert.equal((await rowOf(stays, futsalTeam, data.seasons.futsal)).number, 3);
  });

  test("copying the team's own roster is refused: the next season of the same team is the season wizard's job", async () => {
    const mark = await journalMark();
    assert.deepEqual(await copyRoster(data.teams.footballU15, data.seasons.football, formData({
      sourceTeamId: String(data.teams.footballU15), sourceSeasonId: String(data.seasons.football),
    }), afterCommit), { error: "Jāizvēlas cita komanda. Savu sastāvu nākamajā sezonā pārnes jaunās sezonas vednis." });
    assert.deepEqual(await journalSince(mark), []);
  });

  test("a player removed from his only roster is again a player without a team, and can still be edited", async () => {
    const created = await savePlayer(null, formData({ name: "Atkal Bez Komandas", birthdate: "02.02.2012.", status: "active", isVisible: "on" }), afterCommit);
    assert.ok("ok" in created);
    assert.ok("ok" in await addRosterPlayer(data.teams.footballU15, data.seasons.football, created.ok.id, afterCommit));
    assert.ok("ok" in await removeRosterRow((await rowOf(created.ok.id, data.teams.footballU15, data.seasons.football)).id, afterCommit));
    assert.equal(await db.$count(schema.teamRosters, eq(schema.teamRosters.playerId, created.ok.id)), 0);
    assert.ok("ok" in await savePlayer(created.ok.id, formData({ name: "Atkal Bez Komandas", birthdate: "02.02.2012.", status: "former" }), afterCommit));
  });
});
