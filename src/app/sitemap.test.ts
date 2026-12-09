// The sitemap on schema 1.0.0 with the invented dataset. Proves criterion 7 (plan §6, hidden and former) for the
// sitemap: profiles exactly of the people whose profile opens, at /speletaji/<id> and /vadiba/<id>; an inactive team's
// photo absent; no old profile addresses. Photos come from the photo records (covers, galleries, group photos).
import assert from "node:assert/strict";
import { before, test } from "node:test";

import { eq } from "drizzle-orm";

import * as schema from "@/db/schema";
import { loadPlayerProfile, loadStaffProfile } from "@/lib/public-profile-data";
import { applySchema, db, insertEvent, insertTeam } from "../../test/db";
import { type Dataset, insertDataset } from "../../test/dataset";
import sitemap from "./sitemap";

const at = { createdAt: Date.UTC(2026, 0, 1) };
/** SITE_URL in test/setup.ts. */
const SITE = "http://localhost:3000";

let data: Dataset;
const ids = {} as Record<"hiddenPlayer" | "formerPlayer" | "rosterPhotoPlayer" | "hiddenStaff" | "formerStaff" | "event" | "inactiveTeam", number>;

async function addPhoto(url: string) {
  return (await db.insert(schema.photos).values({ url, ...at }).returning())[0].id;
}

before(async () => {
  await applySchema();
  data = await insertDataset(db);
  const addPlayer = async (name: string, values: Partial<typeof schema.players.$inferInsert>) =>
    (await db.insert(schema.players).values({ name, birthdate: "2010-01-01", status: "active", isVisible: true, ...at, ...values }).returning())[0].id;
  const addStaff = async (name: string, values: Partial<typeof schema.staff.$inferInsert>) =>
    (await db.insert(schema.staff).values({ name, status: "active", isVisible: true, ...at, ...values }).returning())[0].id;

  ids.hiddenPlayer = await addPlayer("Slēptais Spēlētājs", { isVisible: false, photoId: await addPhoto("/uploads/players/slepts.png") });
  ids.formerPlayer = await addPlayer("Bijušais Spēlētājs", { status: "former" });
  // No main photo: the profile shows the roster photo, and so does the sitemap.
  ids.rosterPhotoPlayer = await addPlayer("Formas Spēlētājs", {});
  await db.insert(schema.teamRosters).values({
    playerId: ids.rosterPhotoPlayer, teamId: data.teams.footballU15, seasonId: data.seasons.football, photoId: await addPhoto("/uploads/players/forma.png"), ...at,
  });
  ids.hiddenStaff = await addStaff("Slēptā Trenere", { isVisible: false });
  ids.formerStaff = await addStaff("Bijusī Trenere", { status: "former", photoId: await addPhoto("/uploads/staff/bijusi.png") });

  await db.update(schema.teams).set({ groupPhotoId: await addPhoto("/uploads/teams/u15.jpg") }).where(eq(schema.teams.id, data.teams.footballU15));
  await db.update(schema.teams).set({ groupPhotoId: await addPhoto("/uploads/teams/futzals-u15.jpg") }).where(eq(schema.teams.id, data.teams.futsalU15));
  ids.inactiveTeam = (await insertTeam({ sportId: data.sports.football, name: "U19", isActive: false, groupPhotoId: await addPhoto("/uploads/teams/u19.jpg") })).id;
  await insertTeam({ sportId: data.sports.futsal, name: "U19", isActive: false, groupPhotoId: await addPhoto("/uploads/teams/futzals-u19.jpg") });

  ids.event = (await insertEvent({ title: "Vasaras turnīrs", date: "2026-07-01", photoId: await addPhoto("/uploads/events/turnirs.jpg") })).id;
  await db.insert(schema.eventPhotos).values([
    { eventId: ids.event, photoId: await addPhoto("/uploads/events/b.jpg"), position: 1, ...at },
    { eventId: ids.event, photoId: await addPhoto("/uploads/events/a.jpg"), position: 0, ...at },
  ]);

  const [published] = await db.insert(schema.clubPages).values({ title: "Vēsture", slug: "vesture", description: "Kluba vēsture", body: "<p>.</p>", updatedAt: Date.UTC(2026, 1, 1), ...at }).returning();
  const [draft] = await db.insert(schema.clubPages).values({ title: "Melnraksts", slug: "melnraksts", description: ".", body: "<p>.</p>", isPublished: false, updatedAt: Date.UTC(2026, 1, 1), ...at }).returning();
  await db.insert(schema.clubPagePhotos).values([
    { clubPageId: published.id, photoId: await addPhoto("/uploads/pages/vesture.jpg"), position: 0, ...at },
    { clubPageId: draft.id, photoId: await addPhoto("/uploads/pages/melnraksts.jpg"), position: 0, ...at },
  ]);
});

const entry = async (path: string) => (await sitemap()).find((item) => item.url === `${SITE}${path}`);

test("profiles: exactly the visible people, a former player and former staff included, at the new addresses", async () => {
  const urls = (await sitemap()).map((item) => item.url);
  const playerIds = urls.flatMap((url) => /\/speletaji\/(\d+)$/.exec(url)?.[1] ?? []).map(Number).sort((a, b) => a - b);
  const staffIds = urls.flatMap((url) => /\/vadiba\/(\d+)$/.exec(url)?.[1] ?? []).map(Number).sort((a, b) => a - b);
  assert.deepEqual(playerIds, [
    data.players.namesakeOlder, data.players.namesakeYounger, data.players.goalkeeper, data.players.senior, ids.formerPlayer, ids.rosterPhotoPlayer,
  ].sort((a, b) => a - b));
  assert.deepEqual(staffIds, [data.staff.coach, ids.formerStaff]);
  for (const id of playerIds) assert.notEqual(await loadPlayerProfile(id), null, `player ${id} has a profile`);
  for (const id of staffIds) assert.notEqual(await loadStaffProfile(id), null, `staff ${id} has a profile`);
  assert.equal(await loadPlayerProfile(ids.hiddenPlayer), null);
  assert.equal(await loadStaffProfile(ids.hiddenStaff), null);
});

test("no old profile addresses, no team addresses, no hidden person's photo", async () => {
  const text = JSON.stringify(await sitemap());
  assert.doesNotMatch(text, /\/komanda\/(speletaji|treneri|\d)|#team-|\?komanda=/);
  assert.doesNotMatch(text, /slepts\.png/);
});

test("profile photos: the main photo, or the roster photo the profile shows", async () => {
  assert.deepEqual((await entry(`/speletaji/${data.players.namesakeOlder}`))?.images, [`${SITE}/uploads/players/paraugs-a.png`]);
  assert.deepEqual((await entry(`/speletaji/${ids.rosterPhotoPlayer}`))?.images, [`${SITE}/uploads/players/forma.png`]);
  assert.deepEqual((await entry(`/speletaji/${ids.formerPlayer}`))?.images, []);
  assert.deepEqual((await entry(`/vadiba/${ids.formerStaff}`))?.images, [`${SITE}/uploads/staff/bijusi.png`]);
});

test("section photos: only active teams; the main team is not an academy team", async () => {
  assert.deepEqual((await entry("/akademija"))?.images, [`${SITE}/uploads/teams/u15.jpg`]);
  assert.deepEqual((await entry("/futzals"))?.images, [`${SITE}/uploads/teams/futzals-u15.jpg`]);
  const text = JSON.stringify(await sitemap());
  assert.doesNotMatch(text, /u19\.jpg/, "an inactive team's photo is not in the sitemap");
});

test("articles, events and club pages with their photos; a draft page is absent", async () => {
  assert.deepEqual((await entry(`/jaunumi/sezonas-sakums-${data.articles.seasonStart}`))?.images, [`${SITE}/uploads/news/sezonas-sakums.jpg`]);
  assert.deepEqual((await entry(`/notikumi/vasaras-turnirs-${ids.event}`))?.images, [
    `${SITE}/uploads/events/turnirs.jpg`, `${SITE}/uploads/events/a.jpg`, `${SITE}/uploads/events/b.jpg`,
  ]);
  const page = await entry("/klubs/vesture");
  assert.deepEqual(page?.images, [`${SITE}/uploads/pages/vesture.jpg`]);
  assert.equal((page?.lastModified as Date).toISOString(), "2026-02-01T00:00:00.000Z");
  assert.equal(await entry("/klubs/melnraksts"), undefined);
  assert.doesNotMatch(JSON.stringify(await sitemap()), /melnraksts\.jpg/);
});
