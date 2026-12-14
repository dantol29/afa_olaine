import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { before, test } from "node:test";

import { eq } from "drizzle-orm";

import { deleteClubPage, saveClubPage } from "@/app/admin/(protected)/club-pages/club-page-writes";
import { deleteEvent, saveEvent } from "@/app/admin/(protected)/events/event-writes";
import { deleteArticle } from "@/app/admin/(protected)/jaunumi/article-writes";
import { deletePartner } from "@/app/admin/(protected)/partners/partner-writes";
import * as schema from "@/db/schema";

import { placeFile, servedStatus } from "../../test/admin-content";
import { applySchema, db, TEST_ADMIN_ID, insertTestAdmin } from "../../test/db";
import { type Dataset, insertDataset } from "../../test/dataset";
import { formData } from "../../test/form";

// plan §7, required change 7, the source side: no save removes a photo file. Only the clean-up of a failed upload and the
// owner's removal of unused photos (app/admin/(protected)/foto, tested there) do. The behavioural side of the saves
// (unlinking and deleting leave the files) is in the *-writes.test.ts files of each admin content screen.

const SOURCE_ROOT = path.join(process.cwd(), "src");
const FILE_DELETION = /\b(?:deleteUploadedPhoto|unlink|unlinkSync|rm|rmSync)\s*\(/;
/** uploads.ts defines the deletion; admin-content-write.ts calls it only from discardUploads; the two foto modules are
 *  Neizmantotie foto; the diagnostics export
 *  removes only its own temporary folders in the system's temporary directory (diagnostics/export.test.ts). */
const ALLOWED = ["app/admin/(protected)/foto/orphan-files.ts", "app/admin/(protected)/foto/photo-writes.ts", "lib/admin-content-write.ts", "lib/diagnostics/export.ts", "lib/uploads.ts"];

test("photo files are deleted only by the clean-up of a failed upload and by Neizmantotie foto", () => {
  const files = readdirSync(SOURCE_ROOT, { withFileTypes: true, recursive: true })
    .filter((entry) => entry.isFile() && /\.tsx?$/.test(entry.name) && !/\.test\.tsx?$/.test(entry.name))
    .map((entry) => path.relative(SOURCE_ROOT, path.join(entry.parentPath, entry.name)).split(path.sep).join("/"));
  const deleting = files.filter((file) => FILE_DELETION.test(readFileSync(path.join(SOURCE_ROOT, file), "utf8")));
  assert.deepEqual(deleting.sort(), ALLOWED);

  const helper = readFileSync(path.join(SOURCE_ROOT, "lib/admin-content-write.ts"), "utf8");
  const calls = [...helper.matchAll(/deleteUploadedPhoto\(/g)];
  assert.equal(calls.length, 1, "one call");
  const discard = helper.slice(helper.indexOf("export async function discardUploads"));
  assert.ok(discard.slice(0, discard.indexOf("\n}\n")).includes("deleteUploadedPhoto("), "inside discardUploads");
  assert.ok(files.length > 50, "the scan found the source files");
});

// Plan §7, required change 7, the behavioural side across screens: one photo shared by a player and by an article, an event, a club page
// and a partner. Deleting all four keeps the photo row, the player's link to it and the file, which the site still serves.

let data: Dataset;
const SHARED_URL = "/uploads/players/paraugs-a.png";
const noReset = () => {};
const by = { userId: TEST_ADMIN_ID, afterCommit: noReset };

before(async () => {
  await applySchema();
  await insertTestAdmin();
  data = await insertDataset(db);
  placeFile(SHARED_URL);
});

test("deleting an article, event, club page and partner that share a player's photo leaves the photo readable", async () => {
  const event = await saveEvent(null, formData({ title: "Sapulce", date: "2026-10-14", startTime: "18:00", endTime: "19:00", location: "Olaines pilsētas stadions", galleryList: "[]" }), by);
  const page = await saveClubPage(null, formData({ title: "Vēsture", slug: "vesture", description: "Apraksts", body: "<p>Teksts</p>", actionButtons: "[]" }), by);
  assert.ok("ok" in event && "ok" in page);
  await db.insert(schema.eventPhotos).values({ eventId: event.ok.id, photoId: data.photos.shared, position: 0, createdAt: 1 });
  await db.insert(schema.clubPagePhotos).values({ clubPageId: page.ok.id, photoId: data.photos.shared, position: 0, createdAt: 1 });
  const [partner] = await db.insert(schema.partners).values({ name: "Kopīgs", photoId: data.photos.shared, createdAt: 1 }).returning();

  await deleteArticle(data.articles.seasonStart, by);
  await deleteEvent(event.ok.id, by);
  await deleteClubPage(page.ok.id, by);
  await deletePartner(partner.id, by);

  assert.equal(await db.$count(schema.photos, eq(schema.photos.id, data.photos.shared)), 1, "the photo row stays");
  const [player] = await db.select().from(schema.players).where(eq(schema.players.id, data.players.namesakeOlder));
  assert.equal(player.photoId, data.photos.shared, "the player still points at it");
  assert.equal(await servedStatus(SHARED_URL), 200, "the file is still served");
});
