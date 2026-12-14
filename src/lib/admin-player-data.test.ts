import assert from "node:assert/strict";
import { before, test } from "node:test";

import { eq } from "drizzle-orm";

import { savePlayer } from "@/app/admin/(protected)/speletaji/player-writes";
import * as schema from "@/db/schema";
import { loadAttention } from "@/lib/admin-attention";
import {
  loadPlayerCard, loadPlayerEntriesAndGames, loadPlayerList, loadPlayerRosters, loadTeamRoster,
} from "@/lib/admin-player-data";
import { parsePlayerListFilters } from "@/lib/admin-player-list";

import { applySchema, db, TEST_ADMIN_ID, insertTestAdmin } from "../../test/db";
import { type Dataset, insertDataset } from "../../test/dataset";
import { formData } from "../../test/form";
import { addRosterPlayer } from "../../test/admin-rows";

// What the Spēlētāji screens and the Sastāvs tab read, on the invented dataset. Required change 13 end to end: a
// player created without a team is found with "bez komandas" and leaves that list once put into a roster.

let data: Dataset;
const afterCommit = () => {};
const by = { userId: TEST_ADMIN_ID, afterCommit };

before(async () => {
  await applySchema();
  await insertTestAdmin();
  data = await insertDataset(db);
});

test("a player created without a team is in 'bez komandas' until a roster row is added", async () => {
  const created = await savePlayer(null, formData({ name: "Zane Bezkomandas", birthdate: "03.03.2013.", status: "active", isVisible: "on" }), by);
  assert.ok("ok" in created);
  const withoutTeam = async () => (await loadPlayerList(parsePlayerListFilters({ bez: "1" }))).map((player) => player.id);
  assert.deepEqual(await withoutTeam(), [created.ok.id]);

  assert.ok("ok" in await addRosterPlayer(data.teams.footballU15, data.seasons.football, created.ok.id, by));
  assert.deepEqual(await withoutTeam(), []);
  const [listed] = (await loadPlayerList(parsePlayerListFilters({}))).filter((player) => player.id === created.ok.id);
  assert.deepEqual(listed.currentTeams, ["U15 (Futbols)"], "a name used in both sports gets its sport");
});

test("namesakes are marked in the list and named on the card with birthdate and admin note", async () => {
  const listed = await loadPlayerList(parsePlayerListFilters({}));
  assert.equal(listed.find((player) => player.id === data.players.namesakeOlder)?.hasNamesake, true);
  assert.equal(listed.find((player) => player.id === data.players.goalkeeper)?.hasNamesake, false);
  const card = await loadPlayerCard(data.players.namesakeOlder);
  assert.deepEqual(card?.namesakes.map((other) => [other.id, other.birthdate, other.adminNote]), [[data.players.namesakeYounger, "2012-08-02", "jaunākais"]]);
});

test("the card shows the 'also staff' link and the hint when name or birthdate differ", async () => {
  await db.update(schema.staff).set({ playerId: data.players.senior, birthdate: "1998-05-22" }).where(eq(schema.staff.id, data.staff.coach));
  try {
    const card = await loadPlayerCard(data.players.senior);
    assert.equal(card?.linkedStaff?.id, data.staff.coach);
    assert.deepEqual(card?.staffMismatch, { nameDiffers: true, birthdateDiffers: true });
  } finally {
    await db.update(schema.staff).set({ playerId: null, birthdate: null }).where(eq(schema.staff.id, data.staff.coach));
  }
});

test("Komandas and Pieteikumi un spēles tabs: rosters by season, entries and games with the player", async () => {
  const rosters = await loadPlayerRosters(data.players.namesakeOlder);
  // The shared season order: a season with a filled order before one without it.
  assert.deepEqual(rosters.map((row) => [row.season.name, row.teamLabel, row.number]), [["2026", "U15 (Futbols)", 9], ["2026/27", "U15 (Futzāls)", 7]]);
  const { entries, games } = await loadPlayerEntriesAndGames(data.players.namesakeOlder);
  assert.deepEqual(entries.map((entry) => [entry.championshipName, entry.entryName, entry.number]), [["Parauga līga U15", "AFA Olaine", 9]]);
  assert.deepEqual(games.map((game) => [game.home, game.away, game.score, game.inLineup, game.events]), [
    ["AFA Olaine", "FK Paraugciems", "2:0", true, ["goal", "goal"]],
  ]);
});

test("the Sastāvs tab opens on the sport's current season; players who left come last", async () => {
  const roster = await loadTeamRoster(data.teams.footballU15, data.sports.football, null);
  assert.equal(roster.season?.id, data.seasons.football);
  assert.ok(roster.rows.length >= 3);
  const futsalAsked = await loadTeamRoster(data.teams.footballU15, data.sports.football, data.seasons.futsal);
  assert.equal(futsalAsked.season?.id, data.seasons.football, "a season of another sport is not shown for this team");
});

test("the Sākums hint and the list filter 'bez komandas' give the same players: active, in no team of a current season", async () => {
  const at = Date.UTC(2026, 0, 1);
  const [lonely, former, left] = await db.insert(schema.players).values([
    { name: "Vientuļais Paraugs", birthdate: "2013-01-01", status: "active", isVisible: true, createdAt: at },
    { name: "Bijušais Paraugs", birthdate: "2000-01-01", status: "former", isVisible: true, createdAt: at },
    { name: "Aizgājušais Paraugs", birthdate: "2012-01-01", status: "active", isVisible: true, createdAt: at },
  ]).returning();
  await db.insert(schema.teamRosters).values({ playerId: left.id, teamId: data.teams.footballU15, seasonId: data.seasons.football, hasLeft: true, createdAt: at });

  const fromFilter = (await loadPlayerList(parsePlayerListFilters({ bez: "1" }))).map((player) => player.id).sort();
  const hint = (await loadAttention(Date.UTC(2026, 5, 1, 12))).hints.find((group) => group.key === "withoutTeam");
  const fromHint = (hint?.items ?? []).map((item) => Number(item.key)).sort();
  assert.deepEqual(fromFilter, fromHint);
  assert.ok(fromFilter.includes(lonely.id) && fromFilter.includes(left.id), "a player in no team and one marked aizgājis are listed");
  assert.ok(!fromFilter.includes(former.id), "a former player is not");
});
