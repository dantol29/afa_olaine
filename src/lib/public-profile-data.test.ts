// Profiles /speletaji/<id> and /vadiba/<id> on schema 1.0.0 with the invented dataset. Proves criterion 7 for profiles
// (hidden: not found; visible former: profile with a mark; two roles: "team — role" list), criterion 9 (one photo record
// for a player and a roster) and fix 6 (empty optional values break nothing and are not filled in).
import assert from "node:assert/strict";
import { test } from "node:test";

import { load } from "cheerio";
import { and, eq } from "drizzle-orm";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";

import * as schema from "@/db/schema";
import { PlayerProfileContent, StaffProfileContent } from "@/components/player-profile-content";
import { loadPlayerProfile, loadStaffProfile } from "@/lib/public-profile-data";
import { loadMainTeam } from "@/lib/public-team-data";
import { applySchema, db, insertVenue } from "../../test/db";
import { type Dataset, insertDataset } from "../../test/dataset";

const CREATED_AT = Date.UTC(2026, 0, 1);
const at = { createdAt: CREATED_AT };

let data: Dataset;
test.before(async () => {
  await applySchema();
  data = await insertDataset(db);
});

async function addPhoto(url: string) {
  const [photo] = await db.insert(schema.photos).values({ url, ...at }).returning();
  return photo;
}

test("a visible player's profile: main number and position, main photo, goals from the event feed, ISO birthdate", async () => {
  const profile = await loadPlayerProfile(data.players.namesakeOlder);
  assert.deepEqual(profile, {
    id: data.players.namesakeOlder,
    name: "Pēteris Paraugs",
    number: 9,
    position: "Uzbrucējs",
    birthdate: "2011-03-14",
    nationality: null,
    photoUrl: "/uploads/players/paraugs-a.png",
    goals: 2,
    sportGoals: [{ sportKey: "football", goals: 2 }, { sportKey: "futsal", goals: 0 }],
    isFormer: false,
  });
  assert.equal((await loadPlayerProfile(data.players.namesakeYounger))?.goals, 0, "the namesake has his own record and no goals");
});

test("goals leave out friendlies and cancelled games", async () => {
  const [friendlies] = await db.insert(schema.championships).values({ seasonId: data.seasons.football, name: "Draudzības spēles", isFriendly: true, ...at }).returning();
  const [friendlyEntry] = await db.insert(schema.entries).values({ championshipId: friendlies.id, name: "AFA Olaine", ...at }).returning();
  const venue = await insertVenue({ name: "Parauga laukums" });
  const [friendly] = await db.insert(schema.games).values({ homeEntryId: friendlyEntry.id, awayOpponentId: data.opponents.paraugciems, venueId: venue.id, date: "2026-07-01", startTime: "10:00", homeScore: 1, awayScore: 0, ...at }).returning();
  const [cancelled] = await db.insert(schema.games).values({ homeEntryId: data.entries.first, awayOpponentId: data.opponents.paraugciems, venueId: venue.id, date: "2026-07-08", startTime: "10:00", status: "cancelled", ...at }).returning();
  await db.insert(schema.gameEvents).values([
    { gameId: friendly.id, kind: "goal", side: "home", playerId: data.players.namesakeOlder, ...at },
    { gameId: cancelled.id, kind: "goal", side: "home", playerId: data.players.namesakeOlder, ...at },
  ]);
  assert.equal((await loadPlayerProfile(data.players.namesakeOlder))?.goals, 2);
});

test("goals are of the current season only: after the switch the count starts anew", async () => {
  const [football] = await db.select().from(schema.sports).where(eq(schema.sports.currentSeasonId, data.seasons.football));
  const [next] = await db.insert(schema.seasons).values({ sportId: football.id, name: "2027", sortOrder: 9, ...at }).returning();
  await db.update(schema.sports).set({ currentSeasonId: next.id }).where(eq(schema.sports.id, football.id));
  assert.equal((await loadPlayerProfile(data.players.namesakeOlder))?.goals, 0);
  await db.update(schema.sports).set({ currentSeasonId: data.seasons.football }).where(eq(schema.sports.id, football.id));
  await db.delete(schema.seasons).where(eq(schema.seasons.id, next.id));
  assert.equal((await loadPlayerProfile(data.players.namesakeOlder))?.goals, 2);
});

test("two sports: a number for each; a former player has no goals tile", async () => {
  const player = (await loadPlayerProfile(data.players.namesakeOlder))!;
  const html = (profile: typeof player) => renderToStaticMarkup(createElement(PlayerProfileContent, { player: profile }));
  const both = load(html({ ...player, sportGoals: [{ sportKey: "football", goals: 2 }, { sportKey: "futsal", goals: 0 }] })).text();
  assert.match(both, /2futbolā0futzālāGūtie vārti šosezon/);
  assert.match(load(html({ ...player, sportGoals: player.sportGoals.slice(0, 1) })).text(), /2Gūtie vārti šosezon/, "one sport: the number alone");
  assert.doesNotMatch(html({ ...player, isFormer: true }), /Gūtie vārti/);
});

test("criterion 7: a hidden player has no profile; a visible former player keeps it, marked", async () => {
  await db.update(schema.players).set({ isVisible: false }).where(eq(schema.players.id, data.players.goalkeeper));
  assert.equal(await loadPlayerProfile(data.players.goalkeeper), null);
  assert.equal(await loadPlayerProfile(999_999), null);

  await db.update(schema.players).set({ isVisible: true, status: "former" }).where(eq(schema.players.id, data.players.goalkeeper));
  const former = await loadPlayerProfile(data.players.goalkeeper);
  assert.equal(former?.isFormer, true);
  const $ = load(renderToStaticMarkup(createElement(PlayerProfileContent, { player: former! })));
  assert.equal($("#player-profile-title").text(), "Kārlis Izdomātais");
  assert.match($.root().text(), /Bijušais spēlētājs/);
  await db.update(schema.players).set({ status: "active" }).where(eq(schema.players.id, data.players.goalkeeper));
});

test("a player without a main photo gets the roster photo of the current season", async () => {
  const kit = await addPhoto("/uploads/players/paraugs-b-forma.png");
  await db.update(schema.teamRosters).set({ photoId: kit.id })
    .where(and(eq(schema.teamRosters.playerId, data.players.namesakeYounger), eq(schema.teamRosters.teamId, data.teams.footballU15)));
  assert.equal((await loadPlayerProfile(data.players.namesakeYounger))?.photoUrl, kit.url);
});

test("criterion 9: one photo record serves the player and the roster; replacing it in one place leaves the other", async () => {
  const seniorRoster = and(eq(schema.teamRosters.playerId, data.players.senior), eq(schema.teamRosters.teamId, data.teams.main));
  await db.update(schema.players).set({ photoId: data.photos.shared }).where(eq(schema.players.id, data.players.senior));
  await db.update(schema.teamRosters).set({ photoId: data.photos.shared }).where(seniorRoster);
  const shared = "/uploads/players/paraugs-a.png";
  const card = async () => (await loadMainTeam())?.players.find((player) => player.id === data.players.senior)?.photoUrl;
  const profilePhoto = async () => (await loadPlayerProfile(data.players.senior))?.photoUrl;
  assert.deepEqual([await card(), await profilePhoto()], [shared, shared], "both links point at one record");

  const kit = await addPhoto("/uploads/players/testins-forma.png");
  await db.update(schema.teamRosters).set({ photoId: kit.id }).where(seniorRoster);
  assert.deepEqual([await card(), await profilePhoto()], [kit.url, shared], "roster replaced: the player keeps his photo");
  assert.equal((await db.select().from(schema.photos).where(eq(schema.photos.id, data.photos.shared))).length, 1, "the shared record stays");

  await db.update(schema.teamRosters).set({ photoId: data.photos.shared }).where(seniorRoster);
  const portrait = await addPhoto("/uploads/players/testins-portrets.png");
  await db.update(schema.players).set({ photoId: portrait.id }).where(eq(schema.players.id, data.players.senior));
  assert.deepEqual([await card(), await profilePhoto()], [shared, portrait.url], "player replaced: the roster keeps its photo");
});

test("criterion 7: a staff member with roles in two teams lists each; same-named teams get their sport", async () => {
  const profile = await loadStaffProfile(data.staff.coach);
  assert.equal(profile?.mainRole, "Galvenais treneris");
  assert.equal(profile?.description, "<p>UEFA C licence</p>");
  assert.deepEqual(profile?.positions, [
    { team: "U15 (Futbols)", role: "Galvenais treneris" },
    { team: "U15 (Futzāls)", role: "Galvenais treneris" },
  ]);

  const [assistant] = await db.insert(schema.staffRoles).values({ name: "Trenera palīgs", sortOrder: 2, ...at }).returning();
  await db.insert(schema.staffPositions).values({ staffId: data.staff.coach, roleId: assistant.id, teamId: data.teams.main, ...at });
  await db.insert(schema.staffPositions).values({ staffId: data.staff.coach, roleId: assistant.id, teamId: null, ...at });
  const twoRoles = await loadStaffProfile(data.staff.coach);
  assert.deepEqual(twoRoles?.positions.slice(2), [{ team: "Pamatsastāvs", role: "Trenera palīgs" }, { team: "Klubs", role: "Trenera palīgs" }]);

  const $ = load(renderToStaticMarkup(createElement(StaffProfileContent, { person: twoRoles! })));
  assert.equal($("#player-profile-title + p").text(), "Galvenais treneris", "the main role under the name");
  assert.match($.root().text(), /UEFA C licence/);
  assert.equal($.root().text().includes("Licences izdevējs"), false, "no licence tiles");
});

test("a former coach's profile says «Bijušais treneris»; a former person without a coaching position does not", async () => {
  const noteOf = async (id: number) => {
    const person = await loadStaffProfile(id);
    return load(renderToStaticMarkup(createElement(StaffProfileContent, { person: { ...person!, photoUrl: null } })))("#player-profile-title ~ p").last().text();
  };
  const former = async (name: string, roleName: string | null) => {
    const [person] = await db.insert(schema.staff).values({ name, status: "former", isVisible: true, ...at }).returning();
    if (roleName !== null) {
      const [role] = await db.insert(schema.staffRoles).values({ name: roleName, sortOrder: 9, ...at }).returning();
      await db.insert(schema.staffPositions).values({ staffId: person.id, roleId: role.id, teamId: null, ...at });
    }
    return person.id;
  };
  assert.equal(await noteOf(await former("Izdomāts Treneris", "Vārtsargu treneris")), "Bijušais treneris");
  assert.equal(await noteOf(await former("Izdomāta Trenere", "Trenere")), "Bijušais treneris");
  assert.equal(await noteOf(await former("Izdomāts Vadītājs", "Menedžeris")), "Vairs nav klubā");
  assert.equal(await noteOf(await former("Izdomāts Bezamata", null)), "Vairs nav klubā");
  const active = renderToStaticMarkup(createElement(StaffProfileContent, { person: { ...(await loadStaffProfile(data.staff.coach))!, photoUrl: null } }));
  assert.equal(/Bijušais|Vairs nav/.test(active), false, "no mark on a person who is not former");
});

test("criterion 7: a hidden staff member has no profile", async () => {
  const [hidden] = await db.insert(schema.staff).values({ name: "Slēptais Treneris", status: "active", isVisible: false, ...at }).returning();
  assert.equal(await loadStaffProfile(hidden.id), null);
});

test("fix 6: empty optional values break nothing and are not filled in", async () => {
  const player = await loadPlayerProfile(data.players.namesakeYounger);
  assert.equal(player?.nationality, null);
  const $player = load(renderToStaticMarkup(createElement(PlayerProfileContent, { player: { ...player!, photoUrl: null } })));
  assert.match($player.root().text(), /02\.08\.2012\./, "ISO birthdate shown as DD.MM.YYYY.");
  assert.match($player.root().text(), /—\s*Pilsonība/, "no nationality: a dash, no guessed country");

  const [bare] = await db.insert(schema.staff).values({ name: "Jānis Bezamata", status: "active", isVisible: true, ...at }).returning();
  const person = await loadStaffProfile(bare.id);
  assert.deepEqual(person, { id: bare.id, name: "Jānis Bezamata", photoUrl: null, description: null, mainRole: null, positions: [], isFormer: false });
  const $staff = load(renderToStaticMarkup(createElement(StaffProfileContent, { person: person! })));
  assert.equal($staff("#player-profile-title + p").length, 0, "no positions: no role line");
  assert.equal($staff("#player-stats-title").length, 0, "nothing to list: no Info block");
});
