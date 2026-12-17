import assert from "node:assert/strict";
import { before, describe, test } from "node:test";

import { eq } from "drizzle-orm";

import * as schema from "@/db/schema";
import { loadGameCard, loadGameList, parseGameListFilters } from "@/lib/admin-games-data";
import { withWrite } from "@/lib/write/audit-write";

import { gameVersion, saveGame } from "../app/admin/(protected)/speles/game-writes";
import { applySchema, db, insertEvent, TEST_ADMIN_ID, insertTestAdmin } from "../../test/db";
import { type Dataset, insertDataset } from "../../test/dataset";
import { formData } from "../../test/form";
import { saveGameEvent, saveLineupRow } from "../../test/admin-rows";

// The game card's warnings and the games list on made-up data. The warnings are the admin home's rules on one game:
// goals against the score, a player outside the lineup, an event on the other side than the player's, venue clashes.

let data: Dataset;
const afterCommit = () => {};
const by = { userId: TEST_ADMIN_ID, afterCommit };
const at = { createdAt: Date.UTC(2026, 0, 1) };

before(async () => {
  await applySchema();
  await insertTestAdmin();
  data = await insertDataset(db);
});

async function card(gameId: number) {
  const loaded = await loadGameCard(gameId);
  assert.ok(loaded);
  return loaded;
}

describe("warnings on the game card", () => {
  test("a game of our two entries (Black — Orange) with an event on the other side than the player's lineup side is warned", async () => {
    const id = data.games.derby;
    // The older namesake is in the lineup of the home entry, and his goal is entered for the away side.
    assert.ok("ok" in await saveLineupRow(id, formData({ side: "home", playerId: String(data.players.namesakeOlder), number: "9" }), by));
    assert.ok("ok" in await saveGameEvent(id, null, formData({ kind: "goal", side: "away", playerId: String(data.players.namesakeOlder), minute: "12" }), by));
    const { warnings } = await card(id);
    const side = warnings.filter((warning) => warning.key.startsWith("side-"));
    assert.equal(side.length, 1);
    assert.match(side[0].text, /Pēteris Paraugs: notikums ir pie viesu, bet sastāvā spēlētājs ir pie saimnieku/);
  });

  test("a children's game without a score has goals and no \"goals ≠ score\" warning; with a score that differs, it is warned", async () => {
    const [game] = await db.insert(schema.games).values({ homeEntryId: data.entries.first, awayOpponentId: data.opponents.paraugciems, venueId: data.venues.stadium, date: "2026-03-01", startTime: "10:00", ...at }).returning();
    await saveGameEvent(game.id, null, formData({ kind: "goal", side: "home", playerName: "Bērns A" }), by);
    await saveGameEvent(game.id, null, formData({ kind: "goal", side: "away", playerName: "Bērns B" }), by);
    assert.deepEqual((await card(game.id)).warnings.filter((warning) => warning.key === "goals"), []);

    await db.update(schema.games).set({ homeScore: 3, awayScore: 0 }).where(eq(schema.games.id, game.id));
    const warned = (await card(game.id)).warnings.filter((warning) => warning.key === "goals");
    assert.deepEqual(warned.map((warning) => warning.text), ["Protokolā vārti 1:1, rezultāts 3:0."]);

    await db.update(schema.games).set({ status: "technical" }).where(eq(schema.games.id, game.id));
    assert.deepEqual((await card(game.id)).warnings.filter((warning) => warning.key === "goals"), [], "a technical game's score is awarded");
  });

  test("a player of an event who is not in the lineup is warned only when the lineup is filled in", async () => {
    const [game] = await db.insert(schema.games).values({ homeEntryId: data.entries.first, awayOpponentId: data.opponents.paraugciems, venueId: data.venues.stadium, date: "2026-03-02", startTime: "10:00", ...at }).returning();
    await saveGameEvent(game.id, null, formData({ kind: "goal", side: "home", playerId: String(data.players.goalkeeper), minute: "3" }), by);
    assert.equal((await card(game.id)).warnings.filter((warning) => warning.key.startsWith("outside-")).length, 0);
    await saveLineupRow(game.id, formData({ side: "home", playerId: String(data.players.namesakeOlder) }), by);
    const warned = (await card(game.id)).warnings.filter((warning) => warning.key.startsWith("outside-"));
    assert.deepEqual(warned.map((warning) => warning.text), ["Kārlis Izdomātais ir notikumos, bet nav spēles sastāvā."]);
  });

  test("a game and an event at one venue overlap: the card shows it; at a similar-named venue it does not", async () => {
    const [game] = await db.insert(schema.games).values({ homeEntryId: data.entries.first, awayOpponentId: data.opponents.paraugciems, venueId: data.venues.stadium, date: "2026-03-03", startTime: "10:00", ...at }).returning();
    await insertEvent({ title: "Kluba sapulce", date: "2026-03-03", startTime: "10:30", endTime: "12:00", venueId: data.venues.stadium }, []);
    await insertEvent({ title: "Citā vietā", date: "2026-03-03", startTime: "10:30", endTime: "12:00" }, []);
    const clashes = (await card(game.id)).warnings.filter((warning) => warning.key.startsWith("venue-"));
    assert.equal(clashes.length, 1);
    assert.match(clashes[0].text, /Kluba sapulce/);
  });

  test("the calculated end is shown without the known one, which is kept apart", async () => {
    const result = await saveGame(null, formData({
      championshipId: String(data.championships.league), homeKind: "entry", homeEntryId: String(data.entries.first), awayKind: "opponent",
      awayOpponentId: String(data.opponents.paraugciems), date: "2026-03-04", startTime: "10:00", endTime: "11:10", venue: "Olaines pilsētas stadions",
    }), by);
    assert.ok("ok" in result);
    const loaded = await card(result.ok.id);
    assert.equal(loaded.game.endTime, "11:10");
    assert.deepEqual(loaded.calculatedEnd, { date: "2026-03-04", time: "11:25" });
  });
});

describe("«Protokols labots ar roku»", () => {
  test("only after the admin changed the protocol", async () => {
    const [{ id: gameId }] = await db.insert(schema.games).values({
      homeEntryId: data.entries.first, awayOpponentId: data.opponents.paraugciems, venueId: data.venues.stadium,
      date: "2026-09-09", startTime: "10:00", createdAt: 0,
    }).returning();
    assert.equal((await loadGameCard(gameId))?.protocolManual, false);
    const saved = await saveGameEvent(gameId, null, formData({ kind: "goal", side: "home", minute: "5" }), { userId: TEST_ADMIN_ID, afterCommit: () => {} });
    assert.ok("ok" in saved, JSON.stringify(saved));
    assert.equal((await loadGameCard(gameId))?.protocolManual, true);
  });
});

describe("the games list", () => {
  test("the team filter finds a game of two of our entries once, by the team's number; teams of one name are told apart", async () => {
    const list = await loadGameList(parseGameListFilters({ komanda: String(data.teams.footballU15), visi: "1" }));
    assert.equal(list.rows.filter((row) => row.id === data.games.derby).length, 1);
    const futsal = await loadGameList(parseGameListFilters({ komanda: String(data.teams.futsalU15), visi: "1" }));
    assert.deepEqual(futsal.rows, []);
  });

  test("championship, period and state narrow the list; \"rādīt visus\" brings in championships no longer current", async () => {
    const [old] = await db.insert(schema.championships).values({ seasonId: data.seasons.football, name: "Vecais kauss", isCurrent: false, ...at }).returning();
    const [oldEntry] = await db.insert(schema.entries).values({ championshipId: old.id, name: "AFA Olaine", ...at }).returning();
    const [oldGame] = await db.insert(schema.games).values({ homeEntryId: oldEntry.id, awayOpponentId: data.opponents.paraugciems, venueId: data.venues.stadium, date: "2025-05-01", startTime: "10:00", status: "cancelled", ...at }).returning();

    const current = await loadGameList(parseGameListFilters({}));
    assert.ok(!current.rows.some((row) => row.id === oldGame.id));
    const all = await loadGameList(parseGameListFilters({ visi: "1" }));
    assert.ok(all.rows.some((row) => row.id === oldGame.id));
    assert.deepEqual((await loadGameList(parseGameListFilters({ cempionats: String(old.id), visi: "1" }))).rows.map((row) => row.id), [oldGame.id]);
    assert.deepEqual((await loadGameList(parseGameListFilters({ no: "2025-01-01", lidz: "2025-12-31", visi: "1" }))).rows.map((row) => row.id), [oldGame.id]);
    assert.deepEqual((await loadGameList(parseGameListFilters({ stavoklis: "cancelled", visi: "1" }))).rows.map((row) => row.id), [oldGame.id]);
    // A date that is not an ISO date is ignored, not applied.
    assert.equal(parseGameListFilters({ no: "01.01.2025" }).from, null);
  });

  test("a row shows the sources that deliver the game and whether the admin has edited it", async () => {
    const [source] = await db.insert(schema.sources).values({ entryId: data.entries.first, type: "lff", ...at }).returning();
    await db.insert(schema.gameSources).values({ gameId: data.games.homeWin, sourceId: source.id, externalId: "77", lastSeenAt: Date.now(), ...at });
    const rows = (await loadGameList(parseGameListFilters({ visi: "1" }))).rows;
    const delivered = rows.find((row) => row.id === data.games.homeWin);
    assert.deepEqual(delivered?.sourceTypes, ["lff"]);
    assert.equal(delivered?.score, "2:0");
    assert.equal(delivered?.isEditedByAdmin, false, "inserted by the data set, not by the admin");
    const [shown] = await db.select().from(schema.games).where(eq(schema.games.id, data.games.homeWin));
    const edited = await saveGame(data.games.homeWin, formData({
      version: gameVersion(shown),
      championshipId: String(data.championships.league), homeKind: "entry", homeEntryId: String(data.entries.first), awayKind: "opponent",
      awayOpponentId: String(data.opponents.paraugciems), date: "2026-05-09", startTime: "11:00", venue: "Olaines pilsētas stadions",
      homeScore: "2", awayScore: "0", round: "3. kārta", attendance: "50",
    }), by);
    assert.ok("ok" in edited, JSON.stringify(edited));
    const after = (await loadGameList(parseGameListFilters({ visi: "1" }))).rows.find((row) => row.id === data.games.homeWin);
    assert.equal(after?.isEditedByAdmin, true);
  });

  test("a synced game whose protocol event was edited by the admin is marked as edited by hand", async () => {
    const [game] = await db.insert(schema.games).values({ homeEntryId: data.entries.first, awayOpponentId: data.opponents.paraugciems, venueId: data.venues.stadium, date: "2026-03-20", startTime: "10:00", ...at }).returning();
    const [source] = await db.select().from(schema.sources).limit(1);
    await db.insert(schema.gameSources).values({ gameId: game.id, sourceId: source.id, externalId: "88", lastSeenAt: Date.now(), ...at });
    const find = async () => (await loadGameList(parseGameListFilters({ visi: "1" }))).rows.find((row) => row.id === game.id);
    assert.equal((await find())?.isEditedByAdmin, false);
    assert.ok("ok" in await saveGameEvent(game.id, null, formData({ kind: "goal", side: "home", playerName: "Kāds" }), by));
    assert.equal((await find())?.isEditedByAdmin, true);
  });

  test("a merge moving a synced game to another venue is not an edit by hand", async () => {
    const [game] = await db.insert(schema.games).values({ homeEntryId: data.entries.first, awayOpponentId: data.opponents.paraugciems, venueId: data.venues.stadium, date: "2026-03-21", startTime: "10:00", ...at }).returning();
    const [source] = await db.select().from(schema.sources).limit(1);
    await db.insert(schema.gameSources).values({ gameId: game.id, sourceId: source.id, externalId: "89", lastSeenAt: Date.now(), ...at });
    const [other] = await db.insert(schema.venues).values({ name: "Apvienotā vieta", ...at }).returning();
    await withWrite({ actor: "admin", userId: TEST_ADMIN_ID, afterCommit }, (writer) => writer.update(schema.games, { id: game.id }, { venueId: other.id }, { mark: { merge: data.venues.stadium } }));
    const find = async () => (await loadGameList(parseGameListFilters({ visi: "1" }))).rows.find((row) => row.id === game.id);
    assert.equal((await find())?.isEditedByAdmin, false);
  });
});

describe("the list of played games without a score", () => {
  test("the address filter turns on, and every game it lists has no score and has been played", async () => {
    assert.equal(parseGameListFilters({ bezrez: "1" }).scoreless, true);
    assert.equal(parseGameListFilters({}).scoreless, false);
    const { rows } = await loadGameList(parseGameListFilters({ bezrez: "1", visi: "1" }));
    assert.ok(rows.every((row) => row.score === null && row.date <= new Date().toISOString().slice(0, 10)));
  });
});
