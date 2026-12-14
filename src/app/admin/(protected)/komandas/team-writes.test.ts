import assert from "node:assert/strict";
import { before, describe, test } from "node:test";

import { and, eq } from "drizzle-orm";

import * as schema from "@/db/schema";
import { ORDER_FIELD } from "@/lib/admin-batch-fields";
import { loadTeamOptions } from "@/lib/admin-club-data";
import { listVersion } from "@/lib/admin-list-order";

import { filesIn, journalMark, journalSince, journalSummary, placeFile, pngFile, servedStatus } from "../../../../../test/admin-content";
import { applySchema, db, TEST_ADMIN_ID, insertTestAdmin } from "../../../../../test/db";
import { type Dataset, insertDataset } from "../../../../../test/dataset";
import { formData } from "../../../../../test/form";
import { deleteTeam, readTeamCircles, saveTeam, saveTeamOrder } from "./team-writes";

// A team's card: saves go through the write layer as the admin; the group photo is a shared `photos` row, so replacing
// or unlinking it, or deleting the team, leaves the player's and the roster's photo and the file in place. The main
// team of a sport stays active and in its sport; a team with rosters keeps its sport.

let data: Dataset;
const afterCommit = () => {};
const by = { userId: TEST_ADMIN_ID, afterCommit };
const SHARED_URL = "/uploads/players/paraugs-a.png";

async function team(id: number) {
  const [row] = await db.select().from(schema.teams).where(eq(schema.teams.id, id));
  return row;
}

function card(teamRow: typeof schema.teams.$inferSelect, changes: Record<string, string | File> = {}) {
  return formData({
    name: teamRow.name, sportId: String(teamRow.sportId), gender: teamRow.gender,
    ...(teamRow.isActive ? { isActive: "on" } : {}), ...changes,
  });
}

before(async () => {
  await applySchema();
  await insertTestAdmin();
  data = await insertDataset(db);
  placeFile(SHARED_URL);
});

describe("saveTeam", () => {
  test("a new team with a photo: photo row and team, both journaled as the admin", async () => {
    const mark = await journalMark();
    const result = await saveTeam(null, formData({
      name: "U9", sportId: String(data.sports.football), gender: "female", isActive: "on", photo: pngFile(1200, 800),
    }), by);
    assert.ok("ok" in result);
    const journal = await journalSince(mark);
    assert.deepEqual(journalSummary(journal), ["photos create", "teams create"]);
    assert.ok(journal.every((row) => row.actor === "admin"));
    const created = await team(result.ok.id);
    const others = (await db.select().from(schema.teams)).filter((row) => row.id !== created.id);
    assert.deepEqual([created.gender, created.sort, created.isActive], ["female", Math.max(...others.map((row) => row.sort)) + 1, true], "a new team stands last");
    assert.equal(filesIn("clubs").length, 1);
  });

  test("shared photo: replacing the team photo keeps the player's and the roster's photo, and the file is still served", async () => {
    const teamId = data.teams.footballU15;
    // The group photo, a player's main photo and a roster photo are one `photos` row.
    await db.update(schema.teams).set({ groupPhotoId: data.photos.shared }).where(eq(schema.teams.id, teamId));
    await db.update(schema.teamRosters).set({ photoId: data.photos.shared })
      .where(and(eq(schema.teamRosters.teamId, teamId), eq(schema.teamRosters.playerId, data.players.namesakeOlder)));

    const mark = await journalMark();
    const result = await saveTeam(teamId, card(await team(teamId), { photo: pngFile() }), by);
    assert.ok("ok" in result);
    assert.deepEqual(journalSummary(await journalSince(mark)), ["photos create", "teams update"]);
    assert.notEqual((await team(teamId)).groupPhotoId, data.photos.shared);

    const [player] = await db.select().from(schema.players).where(eq(schema.players.id, data.players.namesakeOlder));
    assert.equal(player.photoId, data.photos.shared, "the player keeps the shared photo");
    const [roster] = await db.select().from(schema.teamRosters)
      .where(and(eq(schema.teamRosters.teamId, teamId), eq(schema.teamRosters.playerId, data.players.namesakeOlder)));
    assert.equal(roster.photoId, data.photos.shared, "the roster keeps the shared photo");
    assert.equal(await db.$count(schema.photos, eq(schema.photos.id, data.photos.shared)), 1);
    assert.equal(await servedStatus(SHARED_URL), 200);
  });

  test("'Noņemt foto' unlinks the shared photo only: the row and the file stay", async () => {
    const teamId = data.teams.footballU15;
    await db.update(schema.teams).set({ groupPhotoId: data.photos.shared }).where(eq(schema.teams.id, teamId));
    const mark = await journalMark();
    assert.ok("ok" in await saveTeam(teamId, card(await team(teamId), { removePhoto: "on" }), by));
    const journal = await journalSince(mark);
    assert.deepEqual(journalSummary(journal), ["teams update"]);
    assert.deepEqual(journal[0].after, { group_photo_id: null });
    assert.equal(await db.$count(schema.photos, eq(schema.photos.id, data.photos.shared)), 1);
    assert.equal(await servedStatus(SHARED_URL), 200);
  });

  test("an unchanged save writes nothing; a mixed team keeps its gender", async () => {
    const futsal = await team(data.teams.futsalU15);
    assert.equal(futsal.gender, "mixed");
    const mark = await journalMark();
    assert.ok("ok" in await saveTeam(futsal.id, card(futsal), by));
    assert.deepEqual(await journalSince(mark), []);
  });

  test("the main team cannot be made inactive or moved to another sport; nothing is saved", async () => {
    const main = await team(data.teams.main);
    const mark = await journalMark();
    const inactive = card(main);
    inactive.delete("isActive");
    assert.deepEqual(await saveTeam(main.id, inactive, by), {
      error: "Šī ir sporta veida pamatkomanda: to var padarīt neaktīvu tikai pēc tam, kad sadaļā Sezonas → Sporta veidi izvēlēta cita pamatkomanda.",
    });
    assert.deepEqual(await saveTeam(main.id, card(main, { name: "Pamatsastāvs-2", sportId: String(data.sports.futsal) }), by), {
      error: "Šī ir sporta veida pamatkomanda: sporta veidu var mainīt tikai pēc tam, kad sadaļā Sezonas → Sporta veidi izvēlēta cita pamatkomanda.",
    });
    assert.deepEqual(await journalSince(mark), []);
    assert.equal((await team(main.id)).isActive, true);
  });

  test("a team with rosters keeps its sport; a team name is unique within its sport only", async () => {
    const u15 = await team(data.teams.footballU15);
    assert.deepEqual(await saveTeam(u15.id, card(u15, { name: "U15 futzāls", sportId: String(data.sports.futsal) }), by), {
      error: "Komandai ir sastāvi, tāpēc sporta veidu mainīt nevar.",
    });
    assert.deepEqual(await saveTeam(u15.id, card(u15, { name: "Pamatsastāvs" }), by), {
      error: "Šim sporta veidam jau ir komanda ar šādu nosaukumu.",
    });
    // Football and futsal may both have a U15.
    assert.equal((await team(data.teams.futsalU15)).name, u15.name);
  });

  test("a team linked to an entry keeps its sport even without rosters", async () => {
    const created = await saveTeam(null, formData({ name: "U10 saistītā", sportId: String(data.sports.football), gender: "male", isActive: "on" }), by);
    assert.ok("ok" in created, JSON.stringify(created));
    await db.insert(schema.entryTeams).values({ entryId: data.entries.second, teamId: created.ok.id });
    const moved = await team(created.ok.id);
    assert.deepEqual(await saveTeam(moved.id, card(moved, { sportId: String(data.sports.futsal) }), by), {
      error: "Komanda ir saistīta ar čempionātu pieteikumiem, tāpēc sporta veidu mainīt nevar.",
    });
  });

  test("a broken link of another sport does not block this sport's team saves", async () => {
    // As if an old database pointed futsal at a football season: only the sports a save touches are checked.
    await db.update(schema.sports).set({ currentSeasonId: data.seasons.football }).where(eq(schema.sports.id, data.sports.futsal));
    try {
      const main = await team(data.teams.main);
      assert.ok("ok" in await saveTeam(main.id, card(main, { gender: "female" }), by));
      assert.equal((await team(main.id)).gender, "female");
    } finally {
      await db.update(schema.sports).set({ currentSeasonId: data.seasons.futsal }).where(eq(schema.sports.id, data.sports.futsal));
    }
  });

  test("an inactive team that is not a main team is saved", async () => {
    const created = await saveTeam(null, formData({ name: "U7", sportId: String(data.sports.football), gender: "male" }), by);
    assert.ok("ok" in created);
    assert.equal((await team(created.ok.id)).isActive, false);
  });
});

describe("a team's place", () => {
  test("an edit of the card keeps it, whatever is sent", async () => {
    await db.update(schema.teams).set({ sort: 40 }).where(eq(schema.teams.id, data.teams.futsalU15));
    const futsal = await team(data.teams.futsalU15);
    assert.ok("ok" in await saveTeam(futsal.id, card(futsal, { name: "U15 zāle", sort: "0" }), by));
    assert.deepEqual([(await team(futsal.id)).name, (await team(futsal.id)).sort], ["U15 zāle", 40]);
  });

  test("the arrows move within the shown teams of one sport: hidden and other sport's teams keep their places", async () => {
    const group = `t${data.sports.football}`;
    const order = async () => (await loadTeamOptions()).map((row) => row.id);
    const circles = await readTeamCircles(db, false);
    const shown = circles[0].groups[group];
    const all = await order();
    assert.ok(shown.length > 1);
    const hidden = all.filter((id) => !shown.includes(id));
    assert.ok(hidden.length > 0, "there is an inactive or futsal team to keep in place");
    const moved = [...shown].reverse();
    const send = formData({ [ORDER_FIELD]: listVersion(circles), [`order:${group}`]: moved.join() });
    assert.ok("ok" in await saveTeamOrder(send, by));
    const after = await order();
    assert.deepEqual(after.filter((id) => shown.includes(id)), moved);
    for (const id of hidden) assert.equal(after.indexOf(id), all.indexOf(id));
    const places = (await db.select().from(schema.teams)).map((row) => row.sort).sort((a, b) => a - b);
    assert.deepEqual(places, places.map((_, index) => index), "numbered from 0 over all teams");

    // With "rādīt visus" the group holds the inactive teams too; sent without it, that order is refused.
    const whole = await readTeamCircles(db, true);
    const everyone = whole[0].groups[group];
    assert.ok(everyone.length > shown.length);
    const request = { [ORDER_FIELD]: listVersion(whole), [`order:${group}`]: [...everyone].reverse().join() };
    assert.deepEqual(await saveTeamOrder(formData(request), by), { error: "Nederīgi dati. Pārlādējiet lapu." });
    assert.ok("ok" in await saveTeamOrder(formData({ ...request, visi: "1" }), by));
  });
});

describe("deleteTeam", () => {
  test("the main team and a team with history are refused with a message; the records stay", async () => {
    assert.deepEqual(await deleteTeam(data.teams.main, by), { error: 'Komandu nevar dzēst: tā ir sporta veida "Futbols" pamatkomanda.' });
    const refused = await deleteTeam(data.teams.footballU15, by);
    assert.ok("error" in refused);
    assert.match(refused.error, /^Komandu nevar dzēst: uz to atsaucas citi ieraksti \(/);
    assert.match(refused.error, /sastāvi: 3/);
    assert.match(refused.error, /Komandu ar vēsturi atzīmējiet kā neaktīvu\.$/);
    assert.equal(await db.$count(schema.teams, eq(schema.teams.id, data.teams.footballU15)), 1);
  });

  test("a team only a news article is about is refused too", async () => {
    const created = await saveTeam(null, formData({ name: "U9 rakstā", sportId: String(data.sports.football), gender: "male", isActive: "on" }), by);
    assert.ok("ok" in created);
    await db.insert(schema.articleTeams).values({ articleId: data.articles.seasonStart, teamId: created.ok.id });
    const refused = await deleteTeam(created.ok.id, by);
    assert.ok("error" in refused);
    assert.match(refused.error, /\(raksti: 1\)/);
    await db.delete(schema.articleTeams).where(eq(schema.articleTeams.teamId, created.ok.id));
    assert.deepEqual(await deleteTeam(created.ok.id, by), { ok: null });
  });

  test("deleting an unused team with the shared photo: journaled, the photo row and file stay", async () => {
    const created = await saveTeam(null, formData({ name: "U8", sportId: String(data.sports.football), gender: "male", isActive: "on" }), by);
    assert.ok("ok" in created);
    await db.update(schema.teams).set({ groupPhotoId: data.photos.shared }).where(eq(schema.teams.id, created.ok.id));
    const mark = await journalMark();
    assert.deepEqual(await deleteTeam(created.ok.id, by), { ok: null });
    assert.deepEqual(journalSummary(await journalSince(mark)), ["teams delete"]);
    assert.equal(await db.$count(schema.photos, eq(schema.photos.id, data.photos.shared)), 1);
    assert.equal(await servedStatus(SHARED_URL), 200);
  });
});
