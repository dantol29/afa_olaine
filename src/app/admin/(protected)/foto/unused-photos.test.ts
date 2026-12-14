import assert from "node:assert/strict";
import { mkdirSync, rmSync, symlinkSync, utimesSync, writeFileSync } from "node:fs";
import path from "node:path";
import { before, beforeEach, describe, test } from "node:test";

import { eq, sql } from "drizzle-orm";
import { getTableConfig } from "drizzle-orm/sqlite-core";

import * as schema from "@/db/schema";
import { withWrite } from "@/lib/write/audit-write";

import { fileExists, journalMark, journalSince, journalSummary, placeFile } from "../../../../../test/admin-content";
import { signInAs } from "../../../../../test/admin-session";
import { applySchema, db, insertTestAdmin, TEST_ADMIN_ID } from "../../../../../test/db";
import { insertDataset } from "../../../../../test/dataset";
import { deleteFiles, deletePhotos } from "./actions";
import { deleteOrphanFiles, findOrphanFiles, MIN_ORPHAN_AGE_MS } from "./orphan-files";
import { deleteUnusedPhotos, findUnusedPhotos, PHOTO_REFERENCES, TEXT_SOURCES } from "./photo-writes";

const by = { userId: TEST_ADMIN_ID, afterCommit: () => {} };
const UPLOADS = process.env.UPLOADS_DIR!;
const fileOf = (url: string) => path.join(UPLOADS, url.slice("/uploads/".length));

/** A file on disk, by default old enough to count. */
function file(url: string, ageMs = 2 * MIN_ORPHAN_AGE_MS) {
  placeFile(url);
  const time = new Date(Date.now() - ageMs);
  utimesSync(fileOf(url), time, time);
}

async function photo(url: string) {
  const [row] = await db.insert(schema.photos).values({ url, createdAt: 1 }).returning();
  return row.id;
}
const rowExists = async (id: number) => (await db.$count(schema.photos, eq(schema.photos.id, id))) === 1;
const unusedUrls = async () => (await findUnusedPhotos()).map(({ url }) => url).sort();
const orphanPaths = async () => (await findOrphanFiles()).map((found) => found.path).sort();

let articleId: number;

before(async () => {
  await applySchema();
  await insertTestAdmin();
  articleId = (await insertDataset(db)).articles.seasonStart;
});

describe("what counts as a use", () => {
  test("every foreign key to photos in the database is covered", async () => {
    const inDatabase = await db.all<{ name: string; column: string }>(sql`
      SELECT m.name AS name, p."from" AS "column" FROM sqlite_master m JOIN pragma_foreign_key_list(m.name) p
      WHERE m.type = 'table' AND p."table" = 'photos'`);
    const covered = PHOTO_REFERENCES.map(({ table, column }) => `${getTableConfig(table).name}.${column.name}`).sort();
    assert.deepEqual(covered, inDatabase.map((row) => `${row.name}.${row.column}`).sort());
    assert.ok(covered.length >= 13, "the schema was read");
  });

  test("a column named like a photo reference is a foreign key", async () => {
    const columns = await db.all<{ name: string; column: string }>(sql`
      SELECT m.name AS name, c.name AS "column" FROM sqlite_master m JOIN pragma_table_info(m.name) c
      WHERE m.type = 'table' AND c.name LIKE '%photo_id'`);
    const covered = new Set(PHOTO_REFERENCES.map(({ table, column }) => `${getTableConfig(table).name}.${column.name}`));
    assert.deepEqual(columns.map((row) => `${row.name}.${row.column}`).filter((name) => !covered.has(name)), []);
  });

  test("a referenced photo is not listed, a free one is", async () => {
    const used = (await db.select({ url: schema.photos.url }).from(schema.photos)
      .innerJoin(schema.articles, eq(schema.articles.photoId, schema.photos.id))).map((row) => row.url);
    const free = await photo("/uploads/news/free.jpg");
    const unused = await unusedUrls();
    assert.ok(unused.includes("/uploads/news/free.jpg"));
    assert.ok(used.length > 0 && used.every((url) => !unused.includes(url)));
    await db.delete(schema.photos).where(eq(schema.photos.id, free));
  });

  test("an address in a stored text is a use: rich text link, button, setting", async () => {
    const names = TEXT_SOURCES.map(({ table }) => getTableConfig(table).name);
    for (const name of ["articles", "events", "club_pages", "club_page_actions", "sports", "staff", "site_settings", "partners"]) {
      assert.ok(names.includes(name), name);
    }
    const inBody = await photo("/uploads/news/in_body.jpg");
    const inAbsolute = await photo("/uploads/news/absolute.jpg");
    const external = await photo("https://example.org/picture.jpg");
    const [before] = await db.select({ body: schema.articles.body }).from(schema.articles).where(eq(schema.articles.id, articleId));
    await db.update(schema.articles).set({
      body: '<p><a href="/uploads/news/in_body.jpg">a</a> <a href="https://club.test/uploads/news/absolute.jpg">b</a> <a href="https://example.org/picture.jpg">c</a></p>',
    }).where(eq(schema.articles.id, articleId));
    file("/uploads/news/linked-only.jpg");
    file("/uploads/news/with space.jpg");
    const [page] = await db.insert(schema.clubPages)
      .values({ title: "T", slug: "t", description: "d", body: '<a href="/uploads/news/with%20space.jpg">s</a>', createdAt: 1, updatedAt: 1 }).returning();
    await db.insert(schema.clubPageActions).values({ clubPageId: page.id, label: "L", href: "/uploads/news/linked-only.jpg", position: 0, createdAt: 1 });

    const unused = await unusedUrls();
    assert.ok(!unused.includes("/uploads/news/in_body.jpg"));
    assert.ok(!unused.includes("/uploads/news/absolute.jpg"));
    assert.ok(unused.includes("https://example.org/picture.jpg"), "a link to an external picture does not need our record");
    assert.deepEqual(await orphanPaths(), [], "linked files without a record are kept");

    await db.update(schema.articles).set({ body: before.body }).where(eq(schema.articles.id, articleId));
    await db.delete(schema.clubPages).where(eq(schema.clubPages.id, page.id));
    await db.delete(schema.photos).where(sql`${schema.photos.id} IN (${inBody}, ${inAbsolute}, ${external})`);
    rmSync(UPLOADS, { recursive: true, force: true });
  });
});

// One file, written in the ways a link may write it.
describe("an address in a text, whatever its spelling", () => {
  const SPELLINGS = [
    "/uploads/x/../news/a.jpg",
    "/uploads/./news/a.jpg",
    "%2Fuploads%2Fnews%2Fa.jpg",
    "https://afaolaine.lv/uploads/news/a.jpg?v=2",
    "/uploads//news/a.jpg",
    "/uploads/news/x/%2e%2e/a.jpg",
    "https://afaolaine.lv/x/../uploads/x/../news/%61.jpg#top",
    "%2Fuploads%2Fx%2F..%2Fnews%2Fa.jpg",
    "/uploads\\news\\a.jpg",
    "/uploads/news/./a.jpg)",
    "../uploads/x/../news/a.jpg",
    "https://example.org/go?to=/uploads/./news/a.jpg&x=1",
  ];
  let id: number;
  let original: string | null;

  before(async () => {
    rmSync(UPLOADS, { recursive: true, force: true });
    [{ body: original }] = await db.select({ body: schema.articles.body }).from(schema.articles).where(eq(schema.articles.id, articleId));
  });
  beforeEach(async () => {
    file("/uploads/news/a.jpg");
    id = await photo("/uploads/news/a.jpg");
  });
  const mention = (text: string) => db.update(schema.articles).set({ body: text }).where(eq(schema.articles.id, articleId));
  const forget = async () => {
    await mention(original ?? "");
    await db.delete(schema.photos).where(eq(schema.photos.id, id));
    rmSync(UPLOADS, { recursive: true, force: true });
  };

  for (const spelling of SPELLINGS) {
    test(`${spelling} is a use: not listed, not removed`, async () => {
      try {
        await mention(`<p><a href="${spelling}">a</a></p>`);
        assert.ok(!(await unusedUrls()).includes("/uploads/news/a.jpg"));
        assert.deepEqual(await deleteUnusedPhotos([id], by), { ok: { deleted: 0, inUse: 1, gone: 0, filesLeft: 0 } });
        assert.equal(fileExists("/uploads/news/a.jpg"), true);
        // Without its record the file is still named by the text.
        await db.delete(schema.photos).where(eq(schema.photos.id, id));
        assert.deepEqual(await orphanPaths(), []);
      } finally {
        await forget();
      }
    });
  }

  test("a record spelled another way than the text is used too", async () => {
    try {
      await db.update(schema.photos).set({ url: "/uploads/news/x/../a.jpg" }).where(eq(schema.photos.id, id));
      await mention('<a href="/uploads/news/a.jpg">a</a>');
      assert.ok(!(await unusedUrls()).includes("/uploads/news/x/../a.jpg"));
    } finally {
      await forget();
    }
  });

  test("an address that leaves the folder names no photo; a photo nobody names is listed", async () => {
    try {
      await mention('<a href="/uploads/../app.db">a</a>');
      assert.ok((await unusedUrls()).includes("/uploads/news/a.jpg"));
    } finally {
      await forget();
    }
  });
});

describe("deleting records", () => {
  beforeEach(() => rmSync(UPLOADS, { recursive: true, force: true }));

  test("the record is journaled and removed, then its file; an external one loses the record only", async () => {
    file("/uploads/news/gone.jpg");
    const own = await photo("/uploads/news/gone.jpg");
    const external = await photo("https://example.org/a.jpg");
    const mark = await journalMark();
    const result = await deleteUnusedPhotos([own, external], by);
    assert.deepEqual(result, { ok: { deleted: 2, inUse: 0, gone: 0, filesLeft: 0 } });
    assert.equal(await rowExists(own), false);
    assert.equal(await rowExists(external), false);
    assert.equal(fileExists("/uploads/news/gone.jpg"), false);
    const journal = await journalSince(mark);
    assert.deepEqual(journalSummary(journal), ["photos delete", "photos delete"]);
    assert.ok(journal.every((row) => row.actor === "admin"));
  });

  test("one that came into use since the page was read stays with its file, and is reported", async () => {
    file("/uploads/news/taken.jpg");
    file("/uploads/news/free.jpg");
    const taken = await photo("/uploads/news/taken.jpg");
    const free = await photo("/uploads/news/free.jpg");
    const [partner] = await db.insert(schema.partners).values({ name: "P", photoId: taken, createdAt: 1 }).returning();
    const result = await deleteUnusedPhotos([taken, free, 999_999], by);
    assert.deepEqual(result, { ok: { deleted: 1, inUse: 1, gone: 1, filesLeft: 0 } });
    assert.equal(await rowExists(taken), true);
    assert.equal(fileExists("/uploads/news/taken.jpg"), true);
    assert.equal(fileExists("/uploads/news/free.jpg"), false);
    await db.delete(schema.partners).where(eq(schema.partners.id, partner.id));
    await db.delete(schema.photos).where(eq(schema.photos.id, taken));
  });

  test("a file another record opens stays; an address out of the uploads folder deletes nothing", async () => {
    file("/uploads/news/shared.jpg");
    const kept = await photo("/uploads/news/shared.jpg");
    const second = await photo("/uploads/news/./shared.jpg");
    const outside = path.join(UPLOADS, "..", "outside.jpg");
    writeFileSync(outside, "x");
    const traversal = await photo("/uploads/../outside.jpg");
    const [partner] = await db.insert(schema.partners).values({ name: "P", photoId: kept, createdAt: 1 }).returning();
    const result = await deleteUnusedPhotos([second, traversal], by);
    assert.ok("ok" in result && result.ok.deleted === 2);
    assert.equal(fileExists("/uploads/news/shared.jpg"), true);
    assert.equal(fileExists("/uploads/../outside.jpg"), true);
    await db.delete(schema.partners).where(eq(schema.partners.id, partner.id));
    await db.delete(schema.photos).where(eq(schema.photos.id, kept));
    rmSync(outside);
  });

  // Other spellings of one address: the record that has it is used, so the file is not the free record's to take.
  const SPELLINGS = [
    "/uploads/news/q.jpg?v=2",
    "/uploads/news/q.jpg#top",
    "https://example.org/uploads/news/q.jpg",
    "/uploads/news/%71.jpg",
    "https://example.org/uploads/news/%71.jpg?v=2#top",
    // Malformed sequences next to readable ones: no throw, and the file is kept.
    "/uploads/news/%71.jpg?x=%E0%A4%A",
    "/uploads/news/%71.jpg%",
    "/uploads/news%2F%71.jpg%FF",
  ];
  for (const spelling of SPELLINGS) {
    test(`a file another record names as ${spelling} stays`, async () => {
      file("/uploads/news/q.jpg");
      const used = await photo(spelling);
      const [partner] = await db.insert(schema.partners).values({ name: "P", photoId: used, createdAt: 1 }).returning();
      const free = await photo("/uploads/news/q.jpg");
      try {
        assert.deepEqual(await deleteUnusedPhotos([free], by), { ok: { deleted: 1, inUse: 0, gone: 0, filesLeft: 0 } });
        assert.equal(fileExists("/uploads/news/q.jpg"), true);
        assert.deepEqual(await orphanPaths(), [], "nor is it an orphan");
      } finally {
        await db.delete(schema.partners).where(eq(schema.partners.id, partner.id));
        await db.delete(schema.photos).where(sql`${schema.photos.id} IN (${used}, ${free})`);
      }
    });
  }

  test("a save queued behind the deletion that starts using the file keeps it", async () => {
    file("/uploads/news/raced.jpg");
    const id = await photo("/uploads/news/raced.jpg");
    const [before] = await db.select({ body: schema.articles.body }).from(schema.articles).where(eq(schema.articles.id, articleId));
    // Both take their turn in the writes' queue in this order: the save runs right after the rows are committed.
    const deletion = deleteUnusedPhotos([id], by);
    const save = withWrite({ actor: "admin", ...by }, async (writer) => {
      await new Promise((resolve) => setTimeout(resolve, 100));
      await writer.update(schema.articles, { id: articleId }, { body: '<p><a href="/uploads/news/raced.jpg">a</a></p>' });
    });
    try {
      // Both must have ended before anything else runs, whichever way they ended.
      await Promise.allSettled([deletion, save]);
      const [result] = await Promise.all([deletion, save]);
      assert.deepEqual(result, { ok: { deleted: 1, inUse: 0, gone: 0, filesLeft: 0 } });
      assert.equal(fileExists("/uploads/news/raced.jpg"), true);
    } finally {
      await db.update(schema.articles).set({ body: before.body }).where(eq(schema.articles.id, articleId));
    }
  });

  test("a linked folder is not followed: the record goes, the file outside stays", async () => {
    const outside = path.join(UPLOADS, "..", "linked-target");
    mkdirSync(outside, { recursive: true });
    mkdirSync(UPLOADS, { recursive: true });
    writeFileSync(path.join(outside, "x.jpg"), "x");
    symlinkSync(outside, path.join(UPLOADS, "linked"));
    const id = await photo("/uploads/linked/x.jpg");
    assert.deepEqual(await deleteUnusedPhotos([id], by), { ok: { deleted: 1, inUse: 0, gone: 0, filesLeft: 0 } });
    assert.equal(fileExists("/uploads/../linked-target/x.jpg"), true);
    rmSync(outside, { recursive: true });
  });

  test("nothing selected, or arguments that are not ids, write nothing", async () => {
    for (const ids of [[], [-1, 1.5, "1"], "1"]) {
      assert.ok("error" in await deleteUnusedPhotos(ids as number[], by));
    }
  });
});

describe("files without a record", () => {
  beforeEach(() => rmSync(UPLOADS, { recursive: true, force: true }));

  test("a missing uploads folder is an empty list", async () => {
    assert.deepEqual(await findOrphanFiles(), []);
    assert.deepEqual(await deleteOrphanFiles(["news/a.jpg"], by), { ok: { deleted: 0, kept: 1, failed: 0 } });
  });

  test("listed: the site's image types, older than an hour, without a record; links are not followed", async () => {
    file("/uploads/news/orphan.jpg");
    file("/uploads/players/deep/orphan.webp");
    file("/uploads/news/young.jpg", MIN_ORPHAN_AGE_MS / 2);
    file("/uploads/news/notes.txt");
    file("/uploads/news/vector.svg");
    file("/uploads/news/recorded.png");
    const recorded = await photo("/uploads/news/recorded.png");
    const outside = path.join(UPLOADS, "..", "elsewhere");
    mkdirSync(outside, { recursive: true });
    writeFileSync(path.join(outside, "secret.jpg"), "x");
    const old = new Date(Date.now() - 2 * MIN_ORPHAN_AGE_MS);
    utimesSync(path.join(outside, "secret.jpg"), old, old);
    symlinkSync(outside, path.join(UPLOADS, "linked"));
    symlinkSync(path.join(outside, "secret.jpg"), path.join(UPLOADS, "news", "link.jpg"));

    assert.deepEqual(await orphanPaths(), ["news/orphan.jpg", "players/deep/orphan.webp"]);
    const result = await deleteOrphanFiles(["linked/secret.jpg", "news/link.jpg", "../elsewhere/secret.jpg", "news/young.jpg", "news/recorded.png"], by);
    assert.deepEqual(result, { ok: { deleted: 0, kept: 5, failed: 0 } });
    assert.equal(fileExists("/uploads/../elsewhere/secret.jpg"), true);
    await db.delete(schema.photos).where(eq(schema.photos.id, recorded));
    rmSync(outside, { recursive: true });
  });

  test("deletes the selected orphans only, and re-checks for a record", async () => {
    file("/uploads/news/a.jpg");
    file("/uploads/news/b.jpg");
    file("/uploads/news/c.jpg");
    const late = await photo("/uploads/news/b.jpg");
    const result = await deleteOrphanFiles(["news/a.jpg", "news/b.jpg"], by);
    assert.deepEqual(result, { ok: { deleted: 1, kept: 1, failed: 0 } });
    assert.equal(fileExists("/uploads/news/a.jpg"), false);
    assert.equal(fileExists("/uploads/news/b.jpg"), true);
    assert.equal(fileExists("/uploads/news/c.jpg"), true);
    await db.delete(schema.photos).where(eq(schema.photos.id, late));
  });
});

test("only the owner deletes", async () => {
  file("/uploads/news/owner.jpg");
  const id = await photo("/uploads/news/owner.jpg");
  await signInAs({ role: "admin" });
  await assert.rejects(deletePhotos([id]));
  await assert.rejects(deleteFiles(["news/owner.jpg"]));
  assert.equal(await rowExists(id), true);
  assert.equal(fileExists("/uploads/news/owner.jpg"), true);

  await signInAs({ role: "owner" });
  // Outside a running request the cache reset fails; the write layer logs that and keeps the deletion.
  assert.deepEqual(await deletePhotos([id]), { message: "Dzēsti foto: 1." });
  assert.equal(fileExists("/uploads/news/owner.jpg"), false);
});
