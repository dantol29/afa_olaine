// Team pages on schema 1.0.0 with the invented dataset: /komanda, /akademija, /futzals and the homepage's non-game
// reads. Proves criterion 7 (hidden and former people, inactive teams) for the team lists, criterion 4 and fix 2's
// read side (the futsal text), and fix 6 for staff without a licence.
import assert from "node:assert/strict";
import { test } from "node:test";

import { count, eq } from "drizzle-orm";

import * as schema from "@/db/schema";
import { loadHomeChampionship } from "@/lib/home-championship-server";
import { getPartnersForAdmin } from "@/lib/partners-server";
import { loadAcademyTeams, loadFutsalDescription, loadFutsalTeams, loadMainTeam } from "@/lib/public-team-data";
import { getSiteSettings, loadHomepagePhoto } from "@/lib/site-settings";
import { applySchema, db, insertTeam } from "../../test/db";
import { type Dataset, insertDataset } from "../../test/dataset";

const CREATED_AT = Date.UTC(2026, 0, 1);
const at = { createdAt: CREATED_AT };

let data: Dataset;
test.before(async () => {
  await applySchema();
  data = await insertDataset(db);
});

async function addPlayer(name: string, values: Partial<typeof schema.players.$inferInsert> = {}) {
  const [player] = await db.insert(schema.players)
    .values({ name, birthdate: "2011-01-01", status: "active", isVisible: true, ...at, ...values })
    .returning();
  return player;
}

async function addToRoster(playerId: number, teamId: number, values: Partial<typeof schema.teamRosters.$inferInsert> = {}) {
  await db.insert(schema.teamRosters).values({ playerId, teamId, seasonId: data.seasons.football, ...at, ...values });
}

async function addStaff(name: string, values: Partial<typeof schema.staff.$inferInsert> = {}) {
  const [person] = await db.insert(schema.staff).values({ name, status: "active", isVisible: true, ...at, ...values }).returning();
  return person;
}

async function addRole(name: string, sortOrder: number | null) {
  const [role] = await db.insert(schema.staffRoles).values({ name, sortOrder, ...at }).returning();
  return role;
}

const names = (people: { name: string }[]) => people.map((person) => person.name);

test("/komanda shows the sport's current main team: its current-season roster with the roster number", async () => {
  const team = await loadMainTeam();
  assert.equal(team?.id, data.teams.main);
  assert.deepEqual(team?.players.map(({ name, number }) => ({ name, number })), [{ name: "Mārtiņš Testiņš", number: 10 }]);

  // Another team made main: /komanda follows the sport's setting, not a remembered team.
  await db.update(schema.sports).set({ mainTeamId: data.teams.footballU15 }).where(eq(schema.sports.id, data.sports.football));
  try {
    assert.equal((await loadMainTeam())?.id, data.teams.footballU15);
    assert.deepEqual((await loadAcademyTeams()).map((team) => team.id), [data.teams.main], "the former main team joins the academy");
  } finally {
    await db.update(schema.sports).set({ mainTeamId: data.teams.main }).where(eq(schema.sports.id, data.sports.football));
  }
});

test("academy and futsal list their own sport's teams; same-named U15s are two teams; namesakes both listed by name", async () => {
  const academy = await loadAcademyTeams();
  assert.deepEqual(academy.map((team) => team.id), [data.teams.footballU15], "the main team is not an academy team");
  assert.deepEqual(names(academy[0].players), ["Kārlis Izdomātais", "Pēteris Paraugs", "Pēteris Paraugs"]);
  assert.deepEqual(academy[0].staff.map(({ name, role }) => ({ name, role })), [{ name: "Andris Trenerītis", role: "Galvenais treneris" }]);

  const futsal = await loadFutsalTeams();
  assert.deepEqual(futsal.map((team) => team.id), [data.teams.futsalU15], "the main futsal team is listed like any other");
  assert.deepEqual(futsal[0].players.map(({ id, number }) => ({ id, number })), [{ id: data.players.namesakeOlder, number: 7 }]);
});

test("criterion 7: hidden and former players and those who left are not in the current rosters", async () => {
  const hidden = await addPlayer("Slēptais Spēlētājs", { isVisible: false });
  const former = await addPlayer("Bijušais Spēlētājs", { status: "former" });
  const left = await addPlayer("Aizgājušais Spēlētājs");
  const external = await addPlayer("Viesis Spēlētājs", { status: "external" });
  for (const player of [hidden, former, external]) await addToRoster(player.id, data.teams.footballU15);
  await addToRoster(left.id, data.teams.footballU15, { hasLeft: true });
  await addToRoster(hidden.id, data.teams.main);
  await addToRoster(former.id, data.teams.main);

  const [academy] = await loadAcademyTeams();
  const shown = academy.players.map((player) => player.id);
  assert.equal(shown.includes(hidden.id), false);
  assert.equal(shown.includes(former.id), false);
  assert.equal(shown.includes(left.id), false);
  assert.equal(shown.includes(external.id), true, "only hidden, former and left are taken out");
  assert.deepEqual((await loadMainTeam())?.players.map((player) => player.id), [data.players.senior]);
});

test("criterion 7: hidden staff are not in a team; a person with two roles shows, in each team, that team's role", async () => {
  const assistantRole = await addRole("Trenera palīgs", 2);
  const doctorRole = await addRole("Ārsts", null);
  const twoRoles = await addStaff("Ilze Divlomu");
  const hiddenCoach = await addStaff("Slēptais Treneris", { isVisible: false });
  const formerCoach = await addStaff("Bijušais Treneris", { status: "former" });
  await db.insert(schema.staffPositions).values([
    { staffId: twoRoles.id, roleId: data.roles.headCoach, teamId: data.teams.main, ...at },
    { staffId: twoRoles.id, roleId: doctorRole.id, teamId: data.teams.footballU15, ...at },
    { staffId: twoRoles.id, roleId: assistantRole.id, teamId: data.teams.footballU15, ...at },
    { staffId: hiddenCoach.id, roleId: data.roles.headCoach, teamId: data.teams.footballU15, ...at },
    { staffId: formerCoach.id, roleId: data.roles.headCoach, teamId: data.teams.footballU15, ...at },
  ]);

  const main = await loadMainTeam();
  assert.deepEqual(main?.staff.map(({ name, role }) => ({ name, role })), [{ name: "Ilze Divlomu", role: "Galvenais treneris" }]);
  const [academy] = await loadAcademyTeams();
  assert.deepEqual(academy.staff.map(({ name, role }) => ({ name, role })), [
    { name: "Andris Trenerītis", role: "Galvenais treneris" },
    { name: "Ilze Divlomu", role: "Trenera palīgs" },
  ], "by role order; inside the team her first role there, not her main role");
});

test("fix 6: a staff member without a licence, description or photo is listed by role, nothing filled in", async () => {
  const role = await addRole("Vārtsargu treneris", 3);
  const bare = await addStaff("Jānis Bezlicences");
  await db.insert(schema.staffPositions).values({ staffId: bare.id, roleId: role.id, teamId: data.teams.futsalU15, ...at });
  const [futsal] = await loadFutsalTeams();
  assert.deepEqual(futsal.staff.find((person) => person.id === bare.id), { id: bare.id, name: "Jānis Bezlicences", role: "Vārtsargu treneris", photoUrl: null });
});

test("criterion 7: an inactive team has no block on /akademija or /futzals; a new active one has", async () => {
  const inactiveFootball = await insertTeam({ sportId: data.sports.football, name: "U17", isActive: false });
  const activeFootball = await insertTeam({ sportId: data.sports.football, name: "U13", sort: 2 });
  const inactiveFutsal = await insertTeam({ sportId: data.sports.futsal, name: "U19", isActive: false });
  await addToRoster(data.players.goalkeeper, inactiveFootball.id);

  assert.deepEqual((await loadAcademyTeams()).map((team) => team.id), [data.teams.footballU15, activeFootball.id]);
  assert.deepEqual((await loadFutsalTeams()).map((team) => team.id), [data.teams.futsalU15]);
  assert.equal((await loadFutsalTeams()).some((team) => team.id === inactiveFutsal.id), false);
});

test("a sport without a current season lists its teams with empty rosters, never a past season", async () => {
  await db.update(schema.sports).set({ currentSeasonId: null }).where(eq(schema.sports.id, data.sports.futsal));
  try {
    const [futsal] = await loadFutsalTeams();
    assert.equal(futsal.id, data.teams.futsalU15);
    assert.deepEqual(futsal.players, []);
  } finally {
    await db.update(schema.sports).set({ currentSeasonId: data.seasons.futsal }).where(eq(schema.sports.id, data.sports.futsal));
  }
});

test("criterion 4 and fix 2: /futzals shows the saved futsal description; an empty one gives no block and no stand-in", async () => {
  assert.equal(await loadFutsalDescription(), "<p>Futzāls ziemā.</p>");
  for (const empty of [null, "", "<p></p>", "<p> </p>"]) {
    await db.update(schema.sports).set({ description: empty }).where(eq(schema.sports.id, data.sports.futsal));
    assert.equal(await loadFutsalDescription(), null, String(empty));
  }
  await db.update(schema.sports).set({ description: "<p>Futzāls ziemā.</p>" }).where(eq(schema.sports.id, data.sports.futsal));
});

test("fix 2: reading the settings writes nothing, even when the row is missing", async () => {
  const settingsRows = async () => (await db.select({ rows: count() }).from(schema.siteSettings))[0].rows;
  assert.equal((await getSiteSettings()).legalName, "Biedrība Parauga klubs");
  const [saved] = await db.select().from(schema.siteSettings);
  await db.delete(schema.siteSettings);
  try {
    await getSiteSettings();
    assert.equal(await settingsRows(), 0);
  } finally {
    await db.insert(schema.siteSettings).values(saved);
  }
});

test("the homepage photo is the first home_photos row by position", async () => {
  assert.equal(await loadHomepagePhoto(), null);
  const [second, first] = await db.insert(schema.photos).values([
    { url: "/uploads/homepage/otra.jpg", ...at },
    { url: "/uploads/homepage/pirma.jpg", ...at },
  ]).returning();
  await db.insert(schema.homePhotos).values([
    { photoId: second.id, position: 1, ...at },
    { photoId: first.id, position: 0, ...at },
  ]);
  assert.equal(await loadHomepagePhoto(), "/uploads/homepage/pirma.jpg");
});

test("partners carry their logo's address and size from photos", async () => {
  const [partner] = await getPartnersForAdmin();
  assert.deepEqual(
    { name: partner.name, logoUrl: partner.logoUrl, logoWidth: partner.logoWidth, logoHeight: partner.logoHeight },
    { name: "Parauga partneris", logoUrl: "https://example.com/logo.png", logoWidth: 300, logoHeight: 120 },
  );
});

test("the partner bar's league mark is the main championship's logo; none without an entry of the main team", async () => {
  assert.equal(await loadHomeChampionship(), null, "the dataset's league has U15 entries only");
  await db.insert(schema.entryTeams).values({ entryId: data.entries.second, teamId: data.teams.main });
  assert.deepEqual(await loadHomeChampionship(), { id: data.championships.league, name: "Parauga līga U15", logoUrl: "/uploads/leagues/parauga-liga.png" });
});
