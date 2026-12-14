// The read-only count of stored records the stricter saves would refuse, on an invented database of the real schema:
// one breach of each kind, and the database file is the same after the count.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, test } from "node:test";

import { SCHEMA_STATEMENTS, SCHEMA_VERSION } from "@olaine/database/schema-sql";

import { countStoredRecords, formatCounts, openReadOnly } from "../scripts/local/stored-record-counts";
import { VIOLA_HOSTS } from "@/lib/sync/registry";

type WritableDatabase = { exec(sql: string): void; close(): void };
const { DatabaseSync } = process.getBuiltinModule("node:sqlite") as unknown as {
  DatabaseSync: new (file: string, options: { enableForeignKeyConstraints: boolean }) => WritableDatabase;
};

const TEST_HOST = "test.example.lv";
const VIOLA_HOST = VIOLA_HOSTS[0];
const folder = mkdtempSync(path.join(tmpdir(), "stored-record-counts-"));
after(() => rmSync(folder, { recursive: true, force: true }));

function inventedDatabase(): string {
  const file = path.join(folder, `site-${Math.random().toString(36).slice(2)}.db`);
  // Foreign keys off: the rows below are only what the count reads, without the chains a real site has.
  const database = new DatabaseSync(file, { enableForeignKeyConstraints: false });
  for (const statement of SCHEMA_STATEMENTS) database.exec(statement);
  const long = (count: number) => "a".repeat(count);
  database.exec(`PRAGMA user_version = ${SCHEMA_VERSION};
    INSERT INTO photos (id, url, created_at) VALUES
      (1, '/uploads/articles/a.jpg', 1),
      (2, 'https://${TEST_HOST}/uploads/articles/b.jpg', 1),
      (3, 'https://${VIOLA_HOST}/logos/c.png', 1);
    INSERT INTO articles (id, slug, title, excerpt, date, category, photo_id, body, created_at) VALUES
      (1, 'ok', '${long(100)}', '${long(250)}', '2026-12-01', 'news', 1, 'Teksts', 1),
      (2, 'long-title', '${long(101)}', 'Ievads', '2026-12-01', 'news', 1, 'Teksts', 1),
      (3, 'long-excerpt', 'Virsraksts', '${long(251)}', '2026-12-01', 'news', 1, 'Teksts', 1),
      (4, 'bad-date', 'Virsraksts', 'Ievads', '12.12.2026', 'news', 1, 'Teksts', 1),
      (5, 'test-link', 'Virsraksts', 'Ievads', '2026-12-01', 'news', 1, '<a href="https://${TEST_HOST.toUpperCase()}/jaunumi">x</a>', 1);
    INSERT INTO venues (id, name, created_at) VALUES (1, 'Stadions', 1), (2, '${long(201)}', 1), (3, '${long(200)}', 1);
    INSERT INTO events (id, title, date, start_time, end_date, end_time, venue_id, created_at) VALUES
      (1, 'Labs', '2026-12-01', '10:00', '2027-12-01', '12:00', 3, 1),
      (2, '${long(101)}', '2026-12-01', '10:00', NULL, '12:00', 1, 1),
      (3, 'Sākums', '2026-13-01', '10:00', NULL, '12:00', 1, 1),
      (4, 'Laiks', '2026-12-01', '10:00', '2026-12-03', '25:00', 1, 1),
      (5, 'Gads', '2026-12-01', '10:00', '2027-12-02', '12:00', 1, 1),
      (6, 'Vieta', '2026-12-01', '10:00', NULL, '12:00', 2, 1);
    INSERT INTO championships (id, season_id, name, periods, period_minutes, created_at) VALUES
      (1, 1, 'Labs', 6, 120, 1), (2, 1, 'Puslaiki', 7, 20, 1), (3, 1, 'Minūtes', 2, 121, 1);
    INSERT INTO sources (id, entry_id, type, created_at) VALUES (1, 1, 'viola', 1), (2, 1, 'viola', 1), (3, 1, 'lff', 1);
    INSERT INTO source_links (id, source_id, name, url, created_at) VALUES
      (1, 1, 'tournament', 'https://${VIOLA_HOST}/calendar?season=7', 1),
      (2, 2, 'tournament', 'https://viola.example/calendar?season=7', 1),
      (3, 3, 'team', 'https://lff.lv/klubi/1/', 1);
    INSERT INTO game_sources (id, game_id, source_id, external_id, url, last_seen_at, created_at) VALUES
      (1, 1, 1, '5', 'https://${VIOLA_HOST}/game/5', 1, 1);
    INSERT INTO sync_runs (id, source_id, status, started_at, created_at) VALUES (1, 1, 'success', 1, 1);
    INSERT INTO sync_requests (id, run_id, source_id, started_at, purpose, host, path, outcome, duration_ms, created_at) VALUES
      (1, 1, 1, 1, 'viola_list', '${VIOLA_HOST}', '/calendar', 'ok', 5, 1);
    INSERT INTO audit_log (id, created_at, actor, table_name, record_key, action, after_json) VALUES
      (1, 1, 'sync', 'articles', '5', 'update', '{"body":"https://${TEST_HOST}/"}');`);
  database.close();
  return file;
}

const sha256 = (file: string) => createHash("sha256").update(readFileSync(file)).digest("hex");

test("finds one record of each kind over the new limits, and none at the limits", () => {
  const file = inventedDatabase();
  const database = openReadOnly(file);
  const counts = countStoredRecords(database, { testHost: TEST_HOST });
  database.close();
  const byRecord = Object.fromEntries(counts.limits.map((item) => [`${item.table} ${item.id}`, item.kinds]));
  assert.deepEqual(byRecord, {
    "articles 2": ["title-length"],
    "articles 3": ["excerpt-length"],
    "articles 4": ["date"],
    "events 2": ["title-length"],
    "events 3": ["start-date"],
    "events 4": ["time"],
    "events 5": ["over-a-year"],
    "events 6": ["place-length"],
    "venues 2": ["place-length"],
    "championships 2": ["regulation"],
    "championships 3": ["regulation"],
  });
});

test("lists the Viola hosts of every place and checks each stored tournament link with the form's rule", () => {
  const database = openReadOnly(inventedDatabase());
  const counts = countStoredRecords(database, { testHost: TEST_HOST });
  database.close();
  assert.deepEqual(counts.viola.links.map((link) => [link.linkId, link.host, link.passes]), [
    [1, VIOLA_HOST, true],
    [2, "viola.example", false],
  ]);
  assert.deepEqual(counts.viola.hosts, [
    { place: "game_sources.url", host: VIOLA_HOST, count: 1 },
    { place: "photos.url (external)", host: VIOLA_HOST, count: 1 },
    { place: "photos.url (external)", host: TEST_HOST, count: 1 },
    { place: "source_links.url", host: VIOLA_HOST, count: 1 },
    { place: "source_links.url", host: "viola.example", count: 1 },
    { place: "sync_requests.host", host: VIOLA_HOST, count: 1 },
  ]);
});

test("finds the test site's address in every text column, photos.url included, whatever the case", () => {
  const database = openReadOnly(inventedDatabase());
  const counts = countStoredRecords(database, { testHost: TEST_HOST });
  database.close();
  assert.deepEqual(counts.testAddress, [
    { table: "articles", column: "body", ids: [5], history: false },
    { table: "audit_log", column: "after_json", ids: [1], history: true },
    { table: "photos", column: "url", ids: [2], history: false },
  ]);
});

test("the count never writes: the file is byte for byte the same, and a write through it is refused", () => {
  const file = inventedDatabase();
  const before = sha256(file);
  const database = openReadOnly(file);
  const report = formatCounts(countStoredRecords(database, { testHost: TEST_HOST }));
  assert.throws(() => database.prepare("DELETE FROM articles").all());
  database.close();
  assert.equal(sha256(file), before);
  // The printed report names records by number only, never their texts.
  assert.ok(!report.includes("Teksts") && !report.includes("Stadions") && report.includes("articles 2"));
});
