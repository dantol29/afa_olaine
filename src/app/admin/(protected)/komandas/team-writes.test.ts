import assert from "node:assert/strict";
import { before, describe, test } from "node:test";

import { and, eq } from "drizzle-orm";

import * as schema from "@/db/schema";

import { filesIn, journalMark, journalSince, journalSummary, placeFile, pngFile, servedStatus } from "../../../../../test/admin-content";
import { applySchema, db } from "../../../../../test/db";
import { type Dataset, insertDataset } from "../../../../../test/dataset";
import { formData } from "../../../../../test/form";
import { deleteTeam, saveTeam } from "./team-writes";

// A team's card: saves go through the write layer as the admin; the group photo is a shared `photos` row, so replacing
// or unlinking it, or deleting the team, leaves the player's and the roster's photo and the file in place. The main
// team of a sport stays active and in its sport; a team with rosters keeps its sport.

let data: Dataset;
const afterCommit = () => {};
const SHARED_URL = "/uploads/players/paraugs-a.png";

async function team(id: number) {
  const [row] = await db.select().from(schema.teams).where(eq(schema.teams.id, id));
  return row;
}

function card(teamRow: typeof schema.teams.$inferSelect, changes: Record<string, string | File> = {}) {
  return formData({
    name: teamRow.name, sportId: String(teamRow.sportId), gender: teamRow.gender, sort: String(teamRow.sort),
    ...(teamRow.isActive ? { isActive: "on" } : {}), ...changes,
  });
}

before(async () => {
  await applySchema();
  data = await insertDataset(db);
  placeFile(SHARED_URL);
});

describe("saveTeam", () => {
  test("a new team with a photo: photo row and team, both journaled as the admin", async () => {
    const mark = await journalMark();
    const result = await saveTeam(null, formData({
      name: "U9", sportId: String(data.sports.football), gender: "female", sort: "5", isActive: "on", photo: pngFile(1200, 800),
    }), afterCommit);
    assert.ok("ok" in result);
    const journal = await journalSince(mark);
    assert.deepEqual(journalSummary(journal), ["photos create", "teams create"]);
    assert.ok(journal.every((row) => row.actor === "admin"));
    const created = await team(result.ok.id);
    assert.deepEqual([created.gender, created.sort, created.isActive], ["female", 5, true]);
    assert.equal(filesIn("clubs").length, 1);
  });

  test("shared photo: replacing the team photo keeps the player's and the roster's photo, and the file is still served", async () => {
    const teamId = data.teams.footballU15;
    // The group photo, a player's main photo and a roster photo are one `photos` row.
    await db.update(schema.teams).set({ groupPhotoId: data.photos.shared }).where(eq(schema.teams.id, teamId));
    await db.update(schema.teamRosters).set({ photoId: data.photos.shared })
      .where(and(eq(schema.teamRosters.teamId, teamId), eq(schema.teamRosters.playerId, data.players.namesakeOlder)));

    const mark = await journalMark();
    const result = await saveTeam(teamId, card(await team(teamId), { photo: pngFile() }), afterCommit);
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
    assert.ok("ok" in await saveTeam(teamId, card(await team(teamId), { removePhoto: "on" }), afterCommit));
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
    assert.ok("ok" in await saveTeam(futsal.id, card(futsal), afterCommit));
    assert.deepEqual(await journalSince(mark), []);
  });

  test("the main team cannot be made inactive or moved to another sport; nothing is saved", async () => {
    const main = await team(data.teams.main);
    const mark = await journalMark();
    const inactive = card(main);
    inactive.delete("isActive");
    assert.deepEqual(await saveTeam(main.id, inactive, afterCommit), {
      error: "Šī ir sporta veida pamatkomanda: to var padarīt neaktīvu tikai pēc tam, kad sadaļā Sezonas → Sporta veidi izvēlēta cita pamatkomanda.",
    });
    assert.deepEqual(await saveTeam(main.id, card(main, { name: "Pamatsastāvs-2", sportId: String(data.sports.futsal) }), afterCommit), {
      error: "Šī ir sporta veida pamatkomanda: sporta veidu var mainīt tikai pēc tam, kad sadaļā Sezonas → Sporta veidi izvēlēta cita pamatkomanda.",
    });
    assert.deepEqual(await journalSince(mark), []);
    assert.equal((await team(main.id)).isActive, true);
  });

  test("a team with rosters keeps its sport; a team name is unique within its sport only", async () => {
    const u15 = await team(data.teams.footballU15);
    assert.deepEqual(await saveTeam(u15.id, card(u15, { name: "U15 futzāls", sportId: String(data.sports.futsal) }), afterCommit), {
      error: "Komandai ir sastāvi, tāpēc sporta veidu mainīt nevar.",
    });
    assert.deepEqual(await saveTeam(u15.id, card(u15, { name: "Pamatsastāvs" }), afterCommit), {
      error: "Šim sporta veidam jau ir komanda ar šādu nosaukumu.",
    });
    // Football and futsal may both have a U15.
    assert.equal((await team(data.teams.futsalU15)).name, u15.name);
  });

  test("a team linked to an entry keeps its sport even without rosters", async () => {
    const created = await saveTeam(null, formData({ name: "U10 saistītā", sportId: String(data.sports.football), gender: "male", sort: "5", isActive: "on" }), afterCommit);
    assert.ok("ok" in created, JSON.stringify(created));
    await db.insert(schema.entryTeams).values({ entryId: data.entries.second, teamId: created.ok.id });
    const moved = await team(created.ok.id);
    assert.deepEqual(await saveTeam(moved.id, card(moved, { sportId: String(data.sports.futsal) }), afterCommit), {
      error: "Komanda ir saistīta ar čempionātu pieteikumiem, tāpēc sporta veidu mainīt nevar.",
    });
  });

  test("a broken link of another sport does not block this sport's team saves", async () => {
    // As if an old database pointed futsal at a football season: only the sports a save touches are checked.
    await db.update(schema.sports).set({ currentSeasonId: data.seasons.football }).where(eq(schema.sports.id, data.sports.futsal));
    try {
      const main = await team(data.teams.main);
      assert.ok("ok" in await saveTeam(main.id, card(main, { sort: "3" }), afterCommit));
      assert.equal((await team(main.id)).sort, 3);
    } finally {
      await db.update(schema.sports).set({ currentSeasonId: data.seasons.futsal }).where(eq(schema.sports.id, data.sports.futsal));
    }
  });

  test("an inactive team that is not a main team is saved", async () => {
    const created = await saveTeam(null, formData({ name: "U7", sportId: String(data.sports.football), gender: "male" }), afterCommit);
    assert.ok("ok" in created);
    assert.equal((await team(created.ok.id)).isActive, false);
  });
});

describe("deleteTeam", () => {
  test("the main team and a team with history are refused with a message; the records stay", async () => {
    assert.deepEqual(await deleteTeam(data.teams.main, afterCommit), { error: 'Komandu nevar dzēst: tā ir sporta veida "Futbols" pamatkomanda.' });
    const refused = await deleteTeam(data.teams.footballU15, afterCommit);
    assert.ok("error" in refused);
    assert.match(refused.error, /^Komandu nevar dzēst: uz to atsaucas citi ieraksti \(/);
    assert.match(refused.error, /sastāvi: 3/);
    assert.match(refused.error, /Komandu ar vēsturi atzīmējiet kā neaktīvu\.$/);
    assert.equal(await db.$count(schema.teams, eq(schema.teams.id, data.teams.footballU15)), 1);
  });

  test("a team only a news article is about is refused too", async () => {
    const created = await saveTeam(null, formData({ name: "U9 rakstā", sportId: String(data.sports.football), gender: "male", isActive: "on" }), afterCommit);
    assert.ok("ok" in created);
    await db.insert(schema.articleTeams).values({ articleId: data.articles.seasonStart, teamId: created.ok.id });
    const refused = await deleteTeam(created.ok.id, afterCommit);
    assert.ok("error" in refused);
    assert.match(refused.error, /\(raksti: 1\)/);
    await db.delete(schema.articleTeams).where(eq(schema.articleTeams.teamId, created.ok.id));
    assert.deepEqual(await deleteTeam(created.ok.id, afterCommit), { ok: null });
  });

  test("deleting an unused team with the shared photo: journaled, the photo row and file stay", async () => {
    const created = await saveTeam(null, formData({ name: "U8", sportId: String(data.sports.football), gender: "male", isActive: "on" }), afterCommit);
    assert.ok("ok" in created);
    await db.update(schema.teams).set({ groupPhotoId: data.photos.shared }).where(eq(schema.teams.id, created.ok.id));
    const mark = await journalMark();
    assert.deepEqual(await deleteTeam(created.ok.id, afterCommit), { ok: null });
    assert.deepEqual(journalSummary(await journalSince(mark)), ["teams delete"]);
    assert.equal(await db.$count(schema.photos, eq(schema.photos.id, data.photos.shared)), 1);
    assert.equal(await servedStatus(SHARED_URL), 200);
  });
});
