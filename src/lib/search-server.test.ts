// Site search on schema 1.0.0 with the invented dataset. Proves criterion 7 (plan §6, hidden and former) for search:
// a person is found exactly when their profile opens; an inactive team is not found; a team leads to its one address
// (?komanda=<id>, /komanda for the main team). Also visible change Г (the sport as a team's detail line) and fix 6 for
// search (staff without a licence, positions or photo).
import assert from "node:assert/strict";
import { before, test } from "node:test";

import { and, eq } from "drizzle-orm";

import * as schema from "@/db/schema";
import { loadPlayerProfile, loadStaffProfile } from "@/lib/public-profile-data";
import { searchSite } from "@/lib/search-server";
import { applySchema, db, insertTeam } from "../../test/db";
import { type Dataset, insertDataset } from "../../test/dataset";

const at = { createdAt: Date.UTC(2026, 0, 1) };

let data: Dataset;
const ids = {} as Record<"hiddenPlayer" | "formerPlayer" | "externalPlayer" | "hiddenStaff" | "formerStaff" | "bareStaff" | "inactiveTeam", number>;

before(async () => {
  await applySchema();
  data = await insertDataset(db);
  const addPlayer = async (name: string, values: Partial<typeof schema.players.$inferInsert>) =>
    (await db.insert(schema.players).values({ name, birthdate: "2010-01-01", status: "active", isVisible: true, ...at, ...values }).returning())[0].id;
  const addStaff = async (name: string, values: Partial<typeof schema.staff.$inferInsert>) =>
    (await db.insert(schema.staff).values({ name, status: "active", isVisible: true, ...at, ...values }).returning())[0].id;

  ids.hiddenPlayer = await addPlayer("Meklējamais Slēptais", { isVisible: false });
  ids.formerPlayer = await addPlayer("Meklējamais Bijušais", { status: "former" });
  ids.externalPlayer = await addPlayer("Meklējamais Viesis", { status: "external" });
  // A former player still on this season's roster: the search names no current team for them.
  await db.insert(schema.teamRosters).values({ playerId: ids.formerPlayer, teamId: data.teams.footballU15, seasonId: data.seasons.football, ...at });

  ids.hiddenStaff = await addStaff("Meklējamā Slēptā", { isVisible: false });
  ids.formerStaff = await addStaff("Meklējamā Bijusī", { status: "former" });
  // No description (licence), no photo, no positions: nothing is put in their place.
  ids.bareStaff = await addStaff("Meklējamā Bez Amata", {});
  await db.insert(schema.staffPositions).values({ staffId: ids.hiddenStaff, roleId: data.roles.headCoach, teamId: data.teams.footballU15, ...at });

  ids.inactiveTeam = (await insertTeam({ sportId: data.sports.football, name: "U19 Meklējamā", isActive: false, sort: 5 })).id;
  await insertTeam({ sportId: data.sports.football, name: "U10 Meklējamā", sort: 6 });
});

test("hidden players and staff are not found; visible ones are, a former player marked and without a team", async () => {
  const results = await searchSite("Meklējam");
  assert.deepEqual(
    results.players.map(({ id, teams, isFormer }) => ({ id, teams, isFormer })).sort((a, b) => a.id - b.id),
    [
      { id: ids.formerPlayer, teams: null, isFormer: true },
      { id: ids.externalPlayer, teams: null, isFormer: false },
    ],
  );
  assert.deepEqual(
    results.staff.map(({ id, role, photoUrl }) => ({ id, role, photoUrl })).sort((a, b) => a.id - b.id),
    [
      { id: ids.formerStaff, role: null, photoUrl: null },
      { id: ids.bareStaff, role: null, photoUrl: null },
    ],
  );
});

test("every person found has a profile that opens, and no hidden one is found by any name", async () => {
  for (const query of ["Meklējam", "Paraugs", "Trenerītis", "Slēpt"]) {
    const results = await searchSite(query);
    for (const player of results.players) assert.notEqual(await loadPlayerProfile(player.id), null, `player ${player.id}`);
    for (const person of results.staff) assert.notEqual(await loadStaffProfile(person.id), null, `staff ${person.id}`);
  }
  const hidden = await searchSite("Slēpt");
  assert.deepEqual([hidden.players, hidden.staff], [[], []]);
});

test("a player's detail is the current teams; a name shared by football and futsal gets the sport", async () => {
  const results = await searchSite("Paraugs");
  const byId = new Map(results.players.map((player) => [player.id, player]));
  assert.equal(byId.get(data.players.namesakeOlder)?.teams, "U15 (Futbols), U15 (Futzāls)");
  assert.equal(byId.get(data.players.namesakeYounger)?.teams, "U15");
  assert.equal(byId.get(data.players.namesakeOlder)?.photoUrl, "/uploads/players/paraugs-a.png");
});

test("a player's photo is the one the profile shows: without a main photo, the roster photo stands in", async () => {
  const youngerPhoto = async () => (await searchSite("Paraugs")).players.find((player) => player.id === data.players.namesakeYounger)?.photoUrl;
  assert.equal(await youngerPhoto(), null, "no main photo and no roster photo: none");
  const [kit] = await db.insert(schema.photos).values({ url: "/uploads/players/paraugs-b-meklesana.png", ...at }).returning();
  await db.update(schema.teamRosters).set({ photoId: kit.id })
    .where(and(eq(schema.teamRosters.playerId, data.players.namesakeYounger), eq(schema.teamRosters.teamId, data.teams.footballU15)));
  assert.equal(await youngerPhoto(), kit.url);
  assert.equal(await youngerPhoto(), (await loadPlayerProfile(data.players.namesakeYounger))?.photoUrl, "the same as in the profile");
});

test("staff detail is the main role", async () => {
  const [coach] = (await searchSite("Trenerītis")).staff;
  assert.deepEqual({ id: coach.id, role: coach.role }, { id: data.staff.coach, role: "Galvenais treneris" });
});

test("teams: inactive ones are not found; each leads to its one address and names its sport", async () => {
  assert.deepEqual((await searchSite("U19")).teams, [], "an inactive team is not found");
  const u15 = (await searchSite("U15")).teams.map(({ id, sport, path }) => ({ id, sport, path })).sort((a, b) => a.id - b.id);
  assert.deepEqual(u15, [
    { id: data.teams.footballU15, sport: "Futbols", path: `/akademija?komanda=${data.teams.footballU15}` },
    { id: data.teams.futsalU15, sport: "Futzāls", path: `/futzals?komanda=${data.teams.futsalU15}` },
  ]);
  assert.deepEqual((await searchSite("Pamatsastāvs")).teams.map(({ path }) => path), ["/komanda"]);
  assert.deepEqual((await searchSite("U10 Meklējamā")).teams.map(({ name }) => name), ["U10 Meklējamā"]);
});

test("articles: found by title or excerpt, with their address and cover photo", async () => {
  const results = await searchSite("uzvar");
  assert.deepEqual(results.articles, [{
    slug: "sezonas-sakums",
    path: `/jaunumi/sezonas-sakums-${data.articles.seasonStart}`,
    title: "Sezonas sākums",
    excerpt: "U15 uzvar pirmajā spēlē.",
    image: "/uploads/news/sezonas-sakums.jpg",
  }]);
});

test("no old addresses and nothing for a query under two letters", async () => {
  assert.deepEqual(await searchSite(" U "), { articles: [], players: [], staff: [], teams: [] });
  const text = JSON.stringify(await searchSite("U15"));
  assert.doesNotMatch(text, /#team-|\/komanda\/(speletaji|treneri|\d)/);
});

test("letter case and Latvian diacritics do not matter, in either direction", async () => {
  const [anna] = await db.insert(schema.players).values({ name: "Vitā ĀBOLIŅA", birthdate: "2010-01-01", status: "active", isVisible: true, ...at }).returning();
  await db.insert(schema.players).values({ name: "Vitā Āboliņa Neredzamā", birthdate: "2010-01-01", status: "active", isVisible: false, ...at });
  const [coach] = await db.insert(schema.staff).values({ name: "Žanis ĶĒNIŅŠ", status: "active", isVisible: true, ...at }).returning();
  const team = await insertTeam({ sportId: data.sports.football, name: "Ūdensroze", sort: 7 });
  await db.update(schema.articles).set({ title: "Čempionu ŠOVAKARS" }).where(eq(schema.articles.id, data.articles.seasonStart));

  for (const query of ["vita", "VITĀ", "āboliņ", "abolin", "Āboliņa"]) {
    assert.deepEqual((await searchSite(query)).players.map((found) => found.id), [anna.id], query);
  }
  for (const query of ["zanis", "ķēniņš", "KENINS"]) {
    assert.deepEqual((await searchSite(query)).staff.map((found) => found.id), [coach.id], query);
  }
  for (const query of ["udensroze", "ŪDENS"]) {
    assert.deepEqual((await searchSite(query)).teams.map((found) => found.id), [team.id], query);
  }
  for (const query of ["cempionu sovakars", "šovakars", "UZVĀR"]) {
    assert.deepEqual((await searchSite(query)).articles.map((found) => found.title), ["Čempionu ŠOVAKARS"], query);
  }
  // A plain letter finds the marked one and the other way round.
  assert.deepEqual((await searchSite("Parauģs")).players.length, (await searchSite("Paraugs")).players.length);
});

test("a query that folds to under two letters finds nothing, not everything", async () => {
  // Combining marks alone, or one letter with its mark typed apart, are two characters before folding.
  for (const query of ["́́", "ā", " ̄ "]) {
    assert.deepEqual(await searchSite(query), { articles: [], players: [], staff: [], teams: [] }, JSON.stringify(query));
  }
});
