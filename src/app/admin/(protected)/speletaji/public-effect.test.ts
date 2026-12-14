import assert from "node:assert/strict";
import { before, test } from "node:test";

import { and, eq } from "drizzle-orm";

import * as schema from "@/db/schema";
import { loadArticles } from "@/lib/jaunumi-server";
import { loadPlayerProfile, loadProfilePlayers, loadProfileStaff, loadStaffProfile } from "@/lib/public-profile-data";
import { loadAcademyTeams, loadFutsalTeams } from "@/lib/public-team-data";
import { searchSite } from "@/lib/search-server";

import { applySchema, db, TEST_ADMIN_ID, insertTestAdmin } from "../../../../../test/db";
import { type Dataset, insertDataset } from "../../../../../test/dataset";
import { formData } from "../../../../../test/form";
import { saveTeam } from "../komandas/team-writes";
import { saveStaff } from "../vadiba/staff-writes";
import { savePlayer } from "./player-writes";
import { addPosition, saveRosterRow } from "../../../../../test/admin-rows";

// Criterion 7 (hidden and former, plan §6) through the admin: what the admin changes on the Spēlētāji card, on a
// roster row, on a team card and on a Vadība card reaches what the public pages read, with no other step. The public loaders are read
// straight after the save (the cached wrappers are reset by the Server Action's afterCommit, counted in
// player-writes.test.ts). Every case uses its own player, so the cases do not depend on each other.

let data: Dataset;
const afterCommit = () => {};
const by = { userId: TEST_ADMIN_ID, afterCommit };
const CREATED_AT = Date.UTC(2026, 0, 1);

/** A visible active player in this season's football U15 roster, with a name only this case uses. */
async function rosteredPlayer(name: string) {
  const [player] = await db.insert(schema.players)
    .values({ name, birthdate: "2011-07-07", status: "active", isVisible: true, createdAt: CREATED_AT })
    .returning();
  const [row] = await db.insert(schema.teamRosters)
    .values({ playerId: player.id, teamId: data.teams.footballU15, seasonId: data.seasons.football, number: 17, createdAt: CREATED_AT })
    .returning();
  return { player, row };
}

function card(player: typeof schema.players.$inferSelect, changes: Record<string, string>, visible = player.isVisible) {
  return formData({ name: player.name, birthdate: "07.07.2011.", status: player.status, ...(visible ? { isVisible: "on" } : {}), ...changes });
}

async function u15PlayerIds() {
  const u15 = (await loadAcademyTeams()).find((team) => team.id === data.teams.footballU15);
  return u15?.players.map((player) => player.id) ?? [];
}

before(async () => {
  await applySchema();
  await insertTestAdmin();
  data = await insertDataset(db);
});

test("unticking 'rādīt mājaslapā': no profile (not found), not in search, sitemap or the team roster", async () => {
  const { player } = await rosteredPlayer("Slēpjamais Testa");
  assert.ok(await loadPlayerProfile(player.id), "visible before the save");
  assert.ok((await u15PlayerIds()).includes(player.id));

  assert.ok("ok" in await savePlayer(player.id, card(player, {}, false), by));

  assert.equal(await loadPlayerProfile(player.id), null, "direct link: not found");
  assert.deepEqual((await searchSite("Slēpjamais")).players, []);
  assert.equal((await loadProfilePlayers()).some((listing) => listing.id === player.id), false, "not in the sitemap");
  assert.equal((await u15PlayerIds()).includes(player.id), false, "not in the team roster");
});

test("status 'bijušais', still shown: profile with the mark, in search and sitemap, but not in the current roster", async () => {
  const { player } = await rosteredPlayer("Bijušais Testa");
  assert.ok("ok" in await savePlayer(player.id, card(player, { status: "former" }), by));

  assert.equal((await loadPlayerProfile(player.id))?.isFormer, true);
  assert.deepEqual((await searchSite("Bijušais Testa")).players.map((found) => [found.id, found.isFormer, found.teams]), [[player.id, true, null]]);
  assert.equal((await loadProfilePlayers()).some((listing) => listing.id === player.id), true, "still in the sitemap");
  assert.equal((await u15PlayerIds()).includes(player.id), false, "not in the current roster");
});

test("'aizgājis' on a roster row: gone from that team's roster and search label, the profile still opens", async () => {
  const { player, row } = await rosteredPlayer("Aizgājušais Testa");
  assert.equal((await searchSite("Aizgājušais")).players[0]?.teams, "U15");

  assert.ok("ok" in await saveRosterRow(row.id, formData({ number: "17", hasLeft: "on" }), by));

  assert.equal((await u15PlayerIds()).includes(player.id), false);
  assert.equal((await searchSite("Aizgājušais")).players[0]?.teams, null);
  assert.equal((await loadPlayerProfile(player.id))?.isFormer, false, "the profile opens, not marked former");
});

test("a team made inactive on its card: no block on its section page and not found by search; its rosters stay", async () => {
  const [team] = await db.insert(schema.teams)
    .values({ sportId: data.sports.futsal, name: "U13 neaktīvai", gender: "male", isActive: true, createdAt: CREATED_AT })
    .returning();
  assert.ok((await loadFutsalTeams()).some((shown) => shown.id === team.id));
  assert.deepEqual((await searchSite("U13 neaktīvai")).teams.map((found) => found.id), [team.id]);

  assert.ok("ok" in await saveTeam(team.id, formData({ name: team.name, sportId: String(team.sportId), gender: "male", sort: "0" }), by));

  assert.equal((await loadFutsalTeams()).some((shown) => shown.id === team.id), false);
  assert.deepEqual((await searchSite("U13 neaktīvai")).teams, []);
  assert.equal(await db.$count(schema.teams, and(eq(schema.teams.id, team.id), eq(schema.teams.isActive, false))), 1);
});

/** A visible active person with a position in this season's football U15 and an article as its author. */
async function staffWithPositionAndArticle(name: string, slug: string) {
  const [person] = await db.insert(schema.staff)
    .values({ name, status: "active", isVisible: true, createdAt: CREATED_AT })
    .returning();
  await db.insert(schema.staffPositions).values({ staffId: person.id, roleId: data.roles.headCoach, teamId: data.teams.footballU15, createdAt: CREATED_AT });
  const [article] = await db.insert(schema.articles)
    .values({ slug, title: name, excerpt: "", date: "2026-06-01", category: "Klubs", photoId: data.photos.cover, authorStaffId: person.id, body: "<p>Teksts.</p>", createdAt: CREATED_AT })
    .returning();
  return { person, article };
}

async function teamStaff(teamId: number, load: typeof loadAcademyTeams) {
  return (await load()).find((team) => team.id === teamId)?.staff ?? [];
}

test("a person hidden on the Vadība card: no profile, not in search, sitemap or team staff; as author the club signs instead", async () => {
  const { person, article } = await staffWithPositionAndArticle("Slēptais Treneris", "slepta-trenera-raksts");
  const authorPath = async () => (await loadArticles()).find((row) => row.id === article.id)?.authorPath;
  assert.ok(await loadStaffProfile(person.id), "visible before the save");
  assert.ok(await authorPath(), "the author name links to the profile before the save");

  assert.ok("ok" in await saveStaff(person.id, formData({ name: person.name, status: "active" }), by));

  assert.equal(await loadStaffProfile(person.id), null, "direct link: not found");
  assert.deepEqual((await searchSite("Slēptais Treneris")).staff, []);
  assert.equal((await loadProfileStaff()).some((listing) => listing.id === person.id), false, "not in the sitemap");
  assert.equal((await teamStaff(data.teams.footballU15, loadAcademyTeams)).some((card) => card.id === person.id), false);
  const shown = (await loadArticles()).find((row) => row.id === article.id);
  assert.deepEqual([shown?.authorName, shown?.authorPosition, shown?.authorPath], [undefined, undefined, undefined], "nothing of the person is left");
});

test("a person given two positions on the Vadība card: the profile lists 'team — role', each team shows its own role", async () => {
  const [person] = await db.insert(schema.staff)
    .values({ name: "Divu Lomu Treneris", status: "active", isVisible: true, createdAt: CREATED_AT })
    .returning();
  const [goalkeeperCoach] = await db.insert(schema.staffRoles).values({ name: "Vārtsargu treneris", sortOrder: 5, createdAt: CREATED_AT }).returning();
  assert.ok("ok" in await addPosition(person.id, formData({ roleId: String(data.roles.headCoach), teamId: String(data.teams.footballU15) }), by));
  assert.ok("ok" in await addPosition(person.id, formData({ roleId: String(goalkeeperCoach.id), teamId: String(data.teams.futsalU15) }), by));

  assert.deepEqual((await loadStaffProfile(person.id))?.positions, [
    { team: "U15 (Futbols)", role: "Galvenais treneris" },
    { team: "U15 (Futzāls)", role: "Vārtsargu treneris" },
  ]);
  const roleIn = async (teamId: number, load: typeof loadAcademyTeams) => (await teamStaff(teamId, load)).find((card) => card.id === person.id)?.role;
  assert.equal(await roleIn(data.teams.footballU15, loadAcademyTeams), "Galvenais treneris");
  assert.equal(await roleIn(data.teams.futsalU15, loadFutsalTeams), "Vārtsargu treneris");
});
