import assert from "node:assert/strict";
import { existsSync, mkdirSync, readdirSync, symlinkSync, readFileSync, rmSync, statSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, before, describe, test } from "node:test";

import { createClient } from "@libsql/client";
import { NextRequest } from "next/server";

import { EXPECTED_TABLES } from "@olaine/database/schema-checks";

import { ADMIN_ONLY_VARIABLE } from "@/lib/admin-only";
import { crossSiteRefusal, respondWithBundle } from "@/lib/diagnostics/download";
import {
  bundleFileName, createDiagnosticsBundle, DiagnosticsRefusal, isInside, MAX_DATABASE_BYTES, REFUSAL_TEXTS, TEMP_FOLDER_PREFIX,
} from "@/lib/diagnostics/export";
import { PROPOSAL_KIND_MEANINGS, VOCABULARY_MARKDOWN } from "@/lib/diagnostics/vocabulary";
import { PROPOSAL_KINDS } from "@/lib/sync/types";
import { withWrite } from "@/lib/write/audit-write";
import * as schema from "@/db/schema";
import { ENVIRONMENT_VARIABLES } from "@/lib/diagnostics/environment";
import { readBuildInfo } from "@/lib/diagnostics/manifest";
import { MASKING_STATEMENTS } from "@/lib/diagnostics/mask";
import { TABLE_MEANINGS } from "@/lib/diagnostics/table-meanings";
import { proxy } from "@/proxy";
import { UPLOADS_ROOT } from "@/lib/uploads";

import {
  ADMIN_MARKERS, createDiagnosticsFixture, type DiagnosticsFixture, LOGIN_KEY, MAIL_ERROR_ADDRESS, SETTINGS_EMAIL_FIRST, SETTINGS_EMAIL_NOW,
} from "../../../test/diagnostics-fixture";
import { unzip } from "../../../test/unzip";

// The diagnostics export on a real database file with invented data. Required: the zip opens, the copy passes the
// integrity check, the masked values are gone from every byte, the manifest lists every table with its count, no
// secret value is in the bundle, a refused or failed export leaves no file behind, and nothing is put in a public folder.

let fixture: DiagnosticsFixture;
const FORBIDDEN = [path.join(process.cwd(), "public"), UPLOADS_ROOT];
const FAKE_SECRETS = {
  SESSION_SECRET: "fake-session-secret-9zx", CRON_SECRET: "fake-cron-secret-3vb",
  TURSO_AUTH_TOKEN: "fake-turso-token-8nm", YOUTUBE_API_KEY: "fake-youtube-key-2lw", SMTP_PASSWORD: "fake-smtp-password-6dj",
  SMTP_USER: "fake-smtp-user-4hg", SMTP_HOST: "smtp.fake-host-7rt.example", SMTP_PORT: "58721",
};

const exportOptions = (overrides: Partial<Parameters<typeof createDiagnosticsBundle>[0]> = {}) => ({
  database: fixture.database, databaseUrl: fixture.databaseUrl, forbiddenFolders: FORBIDDEN, tempRoot: fixture.tempRoot,
  env: { ...FAKE_SECRETS, SITE_ADMIN_ONLY: "1", TZ: "Fake/Setting-Value-61" }, ...overrides,
});
const leftovers = () => readdirSync(fixture.tempRoot);

before(async () => { fixture = await createDiagnosticsFixture(); });
after(() => fixture.remove());

async function openCopy(app: Buffer) {
  const file = path.join(fixture.folder, `opened-${Math.random().toString(36).slice(2)}.db`);
  writeFileSync(file, app);
  return createClient({ url: `file:${file}` });
}

describe("the bundle", () => {
  test("a zip with app.db, MANIFEST.md and manifest.json; the copy opens separately and passes the integrity check", async () => {
    const { fileName, zip } = await createDiagnosticsBundle(exportOptions({ now: () => Date.UTC(2026, 11, 10, 10, 15, 0) }));
    assert.equal(fileName, "afa-diagnostika-20261210T101500Z.zip");
    const files = unzip(zip);
    assert.deepEqual([...files.keys()].sort(), ["MANIFEST.md", "app.db", "manifest.json"]);
    const copy = await openCopy(files.get("app.db")!);
    const integrity = await copy.execute("PRAGMA integrity_check");
    assert.deepEqual(integrity.rows.map((row) => row[0]), ["ok"]);
    const players = await copy.execute("SELECT count(*) AS n FROM players");
    const live = await fixture.database.$client.execute("SELECT count(*) AS n FROM players");
    assert.equal(players.rows[0].n, live.rows[0].n, "the club's data is kept");
    assert.ok(Number(players.rows[0].n) > 0);
    copy.close();
  });

  test("masked values: login counters, the settings address (also in the journal), the mail error", async () => {
    const { zip } = await createDiagnosticsBundle(exportOptions());
    const app = unzip(zip).get("app.db")!;
    const copy = await openCopy(app);
    assert.equal((await copy.execute("SELECT count(*) AS n FROM admin_login_limits")).rows[0].n, 0);
    assert.equal((await copy.execute("SELECT email FROM site_settings")).rows[0].email, "");
    assert.equal((await copy.execute("SELECT count(*) AS n FROM sync_runs WHERE email_error IS NOT NULL")).rows[0].n, 0);
    const journal = await copy.execute("SELECT before_json, after_json FROM audit_log WHERE table_name = 'site_settings'");
    assert.ok(journal.rows.length >= 2, "the two settings saves are journaled");
    for (const row of journal.rows) {
      for (const text of [row.before_json, row.after_json]) {
        if (text !== null) assert.equal(Object.hasOwn(JSON.parse(String(text)), "email"), false);
      }
    }
    assert.ok(journal.rows.some((row) => String(row.after_json).includes("+371 29999999")), "other journaled fields stay");
    copy.close();
    // Also gone from free pages and anywhere else in the file (hence the VACUUM after masking).
    for (const value of [SETTINGS_EMAIL_FIRST, SETTINGS_EMAIL_NOW, MAIL_ERROR_ADDRESS, LOGIN_KEY]) {
      assert.equal(app.includes(Buffer.from(value)), false, `${value} is not in app.db`);
    }
    // The live database still has them: only the copy is masked.
    const live = await fixture.database.$client.execute("SELECT email FROM site_settings");
    assert.equal(live.rows[0].email, SETTINGS_EMAIL_NOW);
    assert.equal((await fixture.database.$client.execute("SELECT count(*) AS n FROM admin_login_limits")).rows[0].n, 1);
  });

  test("masked values: who signs in; the journal still points to each of the two", async () => {
    // A click of each, beside the saves of the settings: the clicks' rows hold no name either.
    for (const [index, userId] of fixture.adminIds.entries()) {
      await withWrite({ actor: "admin", userId, afterCommit: () => {} }, (writer) =>
        writer.recordClick(schema.syncProposals, { id: index + 1 }, "update", { status: "open" }, { status: "rejected" }), fixture.database);
    }
    const { zip } = await createDiagnosticsBundle(exportOptions());
    const files = unzip(zip);
    const copy = await openCopy(files.get("app.db")!);
    const people = await copy.execute("SELECT id, login, display_name, email, password_hash, role FROM admin_users ORDER BY id");
    assert.deepEqual(people.rows.map((row) => ({ ...row })), ADMIN_MARKERS.map((person, index) => ({
      id: index + 1, login: `user-${index + 1}`, display_name: `Lietotājs ${index + 1}`, email: null, password_hash: "", role: person.role,
    })));
    const journal = await copy.execute("SELECT DISTINCT actor_user_id AS id FROM audit_log WHERE actor_user_id IS NOT NULL ORDER BY 1");
    assert.deepEqual(journal.rows.map((row) => row.id), [1, 2]);
    const clicks = await copy.execute("SELECT actor_user_id AS id FROM audit_log WHERE table_name = 'sync_proposals' ORDER BY 1");
    assert.deepEqual(clicks.rows.map((row) => row.id), [1, 2]);
    assert.deepEqual((await copy.execute("PRAGMA foreign_key_check")).rows, []);
    copy.close();
    // "user-1" is left out: after masking it is the first person's stand-in.
    const markers = ADMIN_MARKERS.flatMap((person) => [person.login, person.displayName, person.email, person.passwordHash]).filter((value) => value !== "user-1");
    for (const [name, bytes] of [["zip", zip] as const, ...files]) {
      for (const value of markers) assert.equal(bytes.includes(Buffer.from(value)), false, `${value} is not in ${name}`);
    }
    const live = await fixture.database.$client.execute("SELECT login FROM admin_users ORDER BY id");
    assert.deepEqual(live.rows.map((row) => row.login), ADMIN_MARKERS.map((person) => person.login));
  });

  test("the masking list covers the login counters and ends with the rewrite of the file", () => {
    assert.ok(MASKING_STATEMENTS.some((statement) => statement.includes("admin_login_limits")));
    assert.equal(MASKING_STATEMENTS.at(-1), "VACUUM", "the rewrite comes last");
  });

  test("the manifest lists every table with its row count and meaning, and every section of the design", async () => {
    const { zip } = await createDiagnosticsBundle(exportOptions());
    const files = unzip(zip);
    const manifest = JSON.parse(files.get("manifest.json")!.toString("utf8"));
    const copy = await openCopy(files.get("app.db")!);
    const real = await copy.execute("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name");
    assert.deepEqual(manifest.tables.map((table: { name: string }) => table.name), real.rows.map((row) => row.name));
    assert.deepEqual([...manifest.tables.map((table: { name: string }) => table.name)].sort(), [...EXPECTED_TABLES].sort());
    for (const table of manifest.tables as { name: string; rows: number; meaning: string }[]) {
      const counted = await copy.execute(`SELECT count(*) AS n FROM "${table.name}"`);
      assert.equal(table.rows, counted.rows[0].n, `${table.name} count`);
      assert.ok(table.meaning.length > 10 && !table.meaning.startsWith("(no description"), `${table.name} has a meaning`);
    }
    copy.close();
    assert.equal(manifest.checks.integrityCheck[0], "ok");
    assert.ok(Array.isArray(manifest.checks.schemaProblems));
    assert.equal(manifest.package.schemaVersionExpected, manifest.checks.userVersion);
    for (const section of ["exportedAt", "build", "package", "checks", "tables", "runs", "openProposals", "requestLog", "connections", "ignoredGames", "environment", "howToRead"]) {
      assert.ok(section in manifest, section);
    }
    assert.ok(manifest.runs.length <= 20 && manifest.runs.length >= 1);
    assert.deepEqual(manifest.connections.map((connection: { id: number }) => connection.id).sort(), [fixture.sync.sources.black, fixture.sync.sources.orange].sort());
    assert.ok(manifest.connections.every((connection: { links: { url: string }[] }) => connection.links.every((link) => /^https?:\/\//.test(link.url))));
    const markdown = files.get("MANIFEST.md")!.toString("utf8");
    for (const heading of ["## Export", "## Checks", "## Tables", "## Last 20 sync runs", "## Open proposals", "## Requests of the last 7 days", "## Connections", "## Environment variables", "## How to read"]) {
      assert.ok(markdown.includes(heading), heading);
    }
    for (const table of EXPECTED_TABLES) assert.ok(markdown.includes(`| ${table} |`), `${table} in MANIFEST.md`);
  });

  test("environment variables appear by name only, set or not set; no secret value is anywhere in the bundle", async () => {
    const { zip } = await createDiagnosticsBundle(exportOptions());
    const files = unzip(zip);
    const manifest = JSON.parse(files.get("manifest.json")!.toString("utf8"));
    const state = Object.fromEntries(manifest.environment.map((entry: { name: string; set: boolean }) => [entry.name, entry.set]));
    assert.equal(state.SESSION_SECRET, true);
    assert.equal(state.SITE_ADMIN_ONLY, true);
    assert.equal(state.UPLOADS_DIR, false, "not in the test environment given");
    assert.deepEqual(Object.keys(state).sort(), ENVIRONMENT_VARIABLES.map((variable) => variable.name).sort());

    const everyByte = [zip, ...files.values()];
    for (const value of [...Object.values(FAKE_SECRETS), process.env.SESSION_SECRET, process.env.CRON_SECRET, "Fake/Setting-Value-61"]) {
      if (!value) continue;
      for (const bytes of everyByte) assert.equal(bytes.includes(Buffer.from(value)), false, `${value} leaked`);
    }
    // The default environment (the real process.env of the tests) is read the same way.
    const own = unzip((await createDiagnosticsBundle(exportOptions({ env: undefined }))).zip);
    for (const value of [process.env.SESSION_SECRET, process.env.CRON_SECRET, process.env.TURSO_DATABASE_URL]) {
      for (const bytes of own.values()) assert.equal(bytes.includes(Buffer.from(value!)), false, "process.env value leaked");
    }
  });
});

describe("where the copy lives", () => {
  test("in a private folder under the given temporary root, never in a public folder; removed after success", async () => {
    const targets: string[] = [];
    const watched = new Proxy(fixture.database, {
      get(target, property, receiver) {
        if (property !== "$client") return Reflect.get(target, property, receiver);
        return new Proxy(target.$client, {
          get(client, name) {
            if (name !== "execute") return Reflect.get(client, name).bind?.(client) ?? Reflect.get(client, name);
            return (statement: { args?: string[] }) => { targets.push(String(statement.args?.[0])); return client.execute(statement as never); };
          },
        });
      },
    });
    await createDiagnosticsBundle(exportOptions({ database: watched }));
    assert.equal(targets.length, 1);
    assert.ok(isInside(targets[0], fixture.tempRoot) && path.basename(path.dirname(targets[0])).startsWith(TEMP_FOLDER_PREFIX));
    for (const folder of FORBIDDEN) assert.equal(isInside(targets[0], folder), false);
    assert.deepEqual(leftovers(), []);
    // The default root is the system's temporary directory, which is not under the site's folders.
    for (const folder of FORBIDDEN) assert.equal(isInside(tmpdir(), folder), false);
  });

  test("a temporary root inside a public folder is refused before anything is written", async () => {
    const publicTemp = path.join(process.cwd(), "public", "diag-test-must-not-exist");
    await assert.rejects(createDiagnosticsBundle(exportOptions({ tempRoot: publicTemp })), (error: unknown) => error instanceof DiagnosticsRefusal && error.status === 400 && error.message === REFUSAL_TEXTS.publicFolder);
    assert.equal(existsSync(publicTemp), false);
    await assert.rejects(createDiagnosticsBundle(exportOptions({ tempRoot: path.join(UPLOADS_ROOT, "x") })), DiagnosticsRefusal);
  });

  test("the temporary folder is removed when the export fails: while copying and after the copy", async () => {
    const broken = new Proxy(fixture.database, {
      get: (target, property, receiver) => (property === "$client" ? { execute: async () => { throw new Error("disk exploded"); } } : Reflect.get(target, property, receiver)),
    });
    await assert.rejects(createDiagnosticsBundle(exportOptions({ database: broken })), /disk exploded/);
    assert.deepEqual(leftovers(), []);

    // Fails after the copy was made and masked (the clock is read for the manifest).
    let calls = 0;
    await assert.rejects(createDiagnosticsBundle(exportOptions({ now: () => { calls += 1; if (calls > 1) throw new Error("clock stopped"); return Date.now(); } })), /clock stopped/);
    assert.deepEqual(leftovers(), []);

    // And the next export works: the one-at-a-time flag was released.
    assert.ok((await createDiagnosticsBundle(exportOptions())).zip.length > 0);
    assert.deepEqual(leftovers(), []);
  });

  test("folders of dead exports older than an hour are swept at the start; fresh ones are left", async () => {
    const old = path.join(fixture.tempRoot, `${TEMP_FOLDER_PREFIX}old`);
    const fresh = path.join(fixture.tempRoot, `${TEMP_FOLDER_PREFIX}fresh`);
    for (const folder of [old, fresh]) { mkdirSync(folder); writeFileSync(path.join(folder, "app.db"), "x"); }
    const longAgo = new Date(Date.now() - 2 * 60 * 60 * 1000);
    utimesSync(old, longAgo, longAgo);
    await createDiagnosticsBundle(exportOptions());
    assert.equal(existsSync(old), false);
    assert.equal(existsSync(fresh), true);
    rmSync(fresh, { recursive: true });
  });
});

describe("refusals", () => {
  test("not enough free space: refused with the text and status, nothing created", async () => {
    const size = statSync(path.join(fixture.folder, "live.db")).size;
    let asked: string | null = null;
    await assert.rejects(
      createDiagnosticsBundle(exportOptions({ freeSpace: (folder) => { asked = folder; return 3 * size; } })),
      (error: unknown) => error instanceof DiagnosticsRefusal && error.status === 507 && error.message === "Serverī nepietiek vietas.",
    );
    assert.equal(asked, fixture.tempRoot);
    assert.deepEqual(leftovers(), []);
    // Exactly enough (three copies and the reserve) is accepted.
    assert.ok((await createDiagnosticsBundle(exportOptions({ freeSpace: () => 3 * size + 50 * 1024 * 1024 }))).zip.length > 0);
  });

  test("only a file database: a remote or in-memory address is refused", async () => {
    for (const url of ["libsql://example.turso.io", "file::memory:", undefined]) {
      await assert.rejects(createDiagnosticsBundle(exportOptions({ databaseUrl: url })), (error: unknown) => error instanceof DiagnosticsRefusal && error.status === 400);
    }
  });

  test("one export at a time: a second one started meanwhile is refused with 409", async () => {
    const first = createDiagnosticsBundle(exportOptions());
    await assert.rejects(createDiagnosticsBundle(exportOptions()), (error: unknown) => error instanceof DiagnosticsRefusal && error.status === 409);
    assert.ok((await first).zip.length > 0);
  });

  test("the answer: a zip as an attachment, never cached; a refusal in plain text with its status; any other failure is a plain 500", async () => {
    const ok = await respondWithBundle(() => createDiagnosticsBundle(exportOptions()));
    assert.equal(ok.status, 200);
    assert.equal(ok.headers.get("content-type"), "application/zip");
    assert.match(ok.headers.get("content-disposition") ?? "", /^attachment; filename="afa-diagnostika-\d{8}T\d{6}Z\.zip"$/);
    assert.equal(ok.headers.get("cache-control"), "no-store");
    assert.equal(unzip(Buffer.from(await ok.arrayBuffer())).size, 3);

    const refused = await respondWithBundle(() => createDiagnosticsBundle(exportOptions({ freeSpace: () => 0 })));
    assert.equal(refused.status, 507);
    assert.equal(await refused.text(), "Serverī nepietiek vietas.");
    const original = console.error;
    console.error = () => {};
    try {
      const failed = await respondWithBundle(async () => { throw new Error("secret detail"); });
      assert.equal(failed.status, 500);
      assert.equal((await failed.text()).includes("secret detail"), false);
    } finally { console.error = original; }
  });
});

describe("only for the owner", () => {
  const ADDRESS = "http://localhost:3000/admin/diagnostika/lejupielade";
  const saved = process.env[ADMIN_ONLY_VARIABLE];
  after(() => { if (saved === undefined) delete process.env[ADMIN_ONLY_VARIABLE]; else process.env[ADMIN_ONLY_VARIABLE] = saved; });

  test("without a session the proxy sends a guest to the login page, also in admin-only mode", async () => {
    for (const mode of [undefined, "1"]) {
      if (mode === undefined) delete process.env[ADMIN_ONLY_VARIABLE]; else process.env[ADMIN_ONLY_VARIABLE] = mode;
      const response = await proxy(new NextRequest(ADDRESS));
      assert.equal(response.status, 307, `mode ${mode}`);
      assert.equal(new URL(response.headers.get("location")!).pathname, "/admin/login");
    }
  });

  test("the route handler checks for the owner first, before it touches the database", () => {
    const file = path.join(process.cwd(), "src/app/admin/(protected)/diagnostika/lejupielade/route.ts");
    const source = readFileSync(file, "utf8");
    const body = source.slice(source.indexOf("export async function GET"));
    assert.match(body, /^export async function GET\(request: Request\) \{\n  await requireOwner\(\);/);
    assert.ok(body.indexOf("requireOwner") < body.indexOf("crossSiteRefusal"));
    assert.ok(body.indexOf("crossSiteRefusal") < body.indexOf("createDiagnosticsBundle"));
    // HEAD is declared and refuses: it must never fall back to GET and start an export.
    assert.match(source, /export function HEAD\(\) \{\n  return new Response\(null, \{ status: 405/);
  });
});

describe("pieces", () => {
  test("every table of the schema has a one-line meaning, and none is left over", () => {
    assert.deepEqual(Object.keys(TABLE_MEANINGS).sort(), [...EXPECTED_TABLES].sort());
  });

  test("build info: the build id and the commit written by the hosting build; missing files are 'not recorded'", () => {
    const root = path.join(fixture.folder, "site");
    mkdirSync(path.join(root, ".next"), { recursive: true });
    assert.deepEqual(readBuildInfo(root), { buildId: null, commit: null, dirty: null, builtAt: null });
    writeFileSync(path.join(root, ".next", "BUILD_ID"), "abc123\n");
    assert.deepEqual(readBuildInfo(root), { buildId: "abc123", commit: null, dirty: null, builtAt: null });
    writeFileSync(path.join(root, ".next", "build-info.json"), JSON.stringify({ commit: "1a2b3c4 feat: invented", dirty: true, builtAt: "2026-12-10T10:00:00.000Z" }));
    assert.deepEqual(readBuildInfo(root), { buildId: "abc123", commit: "1a2b3c4 feat: invented", dirty: true, builtAt: "2026-12-10T10:00:00.000Z" });
    writeFileSync(path.join(root, ".next", "build-info.json"), "{broken");
    assert.equal(readBuildInfo(root).commit, null);
  });

  test("the file name carries the UTC time", () => {
    assert.equal(bundleFileName(Date.UTC(2026, 0, 2, 3, 4, 5, 678)), "afa-diagnostika-20260102T030405Z.zip");
  });
});

describe("requests of another site, size limits, and sweeping", () => {
  test("a request another site caused is refused; a typed address, same-origin and clients without the header pass", async () => {
    const check = (value?: string) => crossSiteRefusal(new Headers(value === undefined ? {} : { "sec-fetch-site": value }));
    for (const allowed of [undefined, "same-origin", "none"]) assert.equal(check(allowed), null, String(allowed));
    for (const refused of ["cross-site", "same-site"]) {
      const response = check(refused);
      assert.equal(response?.status, 403, refused);
    }
  });

  test("a database over the limit is refused with 413 before anything is copied", async () => {
    assert.equal(MAX_DATABASE_BYTES, 200 * 1024 * 1024);
    const big = path.join(fixture.folder, "big.db");
    writeFileSync(big, "");
    const { truncateSync } = await import("node:fs");
    truncateSync(big, MAX_DATABASE_BYTES + 1);
    await assert.rejects(
      createDiagnosticsBundle(exportOptions({ databaseUrl: `file:${big}` })),
      (error: unknown) => error instanceof DiagnosticsRefusal && error.status === 413 && error.message === REFUSAL_TEXTS.tooLarge,
    );
    assert.deepEqual(leftovers(), []);
  });

  test("the size of a write-ahead log beside the database counts in the free-space estimate", async () => {
    const wal = path.join(fixture.folder, "live.db-wal");
    const size = statSync(path.join(fixture.folder, "live.db")).size;
    writeFileSync(wal, Buffer.alloc(1024 * 1024));
    try {
      const enough = 3 * size + 50 * 1024 * 1024;
      await assert.rejects(createDiagnosticsBundle(exportOptions({ freeSpace: () => enough })), (error: unknown) => error instanceof DiagnosticsRefusal && error.status === 507);
      assert.ok((await createDiagnosticsBundle(exportOptions({ freeSpace: () => enough + 3 * 1024 * 1024 }))).zip.length > 0);
    } finally { rmSync(wal); }
  });

  test("a link into a public folder does not hide it (real paths)", async () => {
    const link = path.join(fixture.folder, "link-to-public");
    symlinkSync(path.join(process.cwd(), "public"), link);
    assert.equal(isInside(path.join(link, "x"), path.join(process.cwd(), "public")), true);
    await assert.rejects(createDiagnosticsBundle(exportOptions({ tempRoot: path.join(link, "diag-never") })), DiagnosticsRefusal);
    assert.equal(existsSync(path.join(process.cwd(), "public", "diag-never")), false);
  });

  test("tables the schema does not list are dropped from the copy, unread, and named in the manifest", async () => {
    await fixture.database.$client.execute("CREATE TABLE old_notes (note TEXT)");
    await fixture.database.$client.execute("INSERT INTO old_notes VALUES ('unreviewed-private-note-77')");
    try {
      const { zip } = await createDiagnosticsBundle(exportOptions());
      const files = unzip(zip);
      const copy = await openCopy(files.get("app.db")!);
      const tables = (await copy.execute("SELECT name FROM sqlite_master WHERE name = 'old_notes'")).rows;
      assert.equal(tables.length, 0);
      copy.close();
      assert.equal(files.get("app.db")!.includes(Buffer.from("unreviewed-private-note-77")), false);
      const manifest = JSON.parse(files.get("manifest.json")!.toString("utf8"));
      assert.deepEqual(manifest.droppedUnknownTables, ["old_notes"]);
      assert.deepEqual(manifest.checks.schemaProblems, []);
      assert.match(files.get("MANIFEST.md")!.toString("utf8"), /Dropped, unknown tables.*old_notes/);
    } finally { await fixture.database.$client.execute("DROP TABLE old_notes"); }
  });
});

describe("export while the sync writes", () => {
  test("an export started inside a running write waits for it; the copy has all the rows of that write, or none", async () => {
    let release!: () => void;
    const gate = new Promise<void>((resolve) => { release = resolve; });
    let inside!: () => void;
    const started = new Promise<void>((resolve) => { inside = resolve; });
    const [{ n: runsBefore }] = (await fixture.database.$client.execute("SELECT count(*) AS n FROM sync_runs")).rows as unknown as { n: number }[];

    // A run's write, paused after its first row and before its second (as the pipeline's transaction would be).
    const write = withWrite({ actor: "system", afterCommit: () => {} }, async (writer) => {
      const [run] = await writer.service.insert(schema.syncRuns).values({ status: "running", startedAt: 1, createdAt: 1 }).returning();
      inside();
      await gate;
      await writer.service.insert(schema.syncRequests).values({
        runId: run.id, startedAt: 2, purpose: "list", host: "lff.lv", path: "/paused", outcome: "ok", durationMs: 1, createdAt: 2,
      });
    }, fixture.database);
    await started;

    let finished = false;
    const exporting = createDiagnosticsBundle(exportOptions()).then((bundle) => { finished = true; return bundle; });
    await new Promise((resolve) => setTimeout(resolve, 150));
    assert.equal(finished, false, "the export waits for the running write");
    release();
    await write;
    const files = unzip((await exporting).zip);
    const copy = await openCopy(files.get("app.db")!);
    const runs = (await copy.execute("SELECT count(*) AS n FROM sync_runs")).rows[0].n as number;
    const requests = (await copy.execute("SELECT count(*) AS n FROM sync_requests WHERE path = '/paused'")).rows[0].n as number;
    copy.close();
    assert.equal(runs, runsBefore + 1);
    assert.equal(requests, 1, "the run row and its request row are both there");
  });
});

describe("vocabulary", () => {
  test("every proposal kind of the code is explained, and nothing else", () => {
    assert.deepEqual(Object.keys(PROPOSAL_KIND_MEANINGS).sort(), [...PROPOSAL_KINDS].sort());
    for (const kind of PROPOSAL_KINDS) assert.ok(VOCABULARY_MARKDOWN.includes(`- ${kind}: `), kind);
    for (const word of ["partial", "BUSY_TEXT", "WRITE_FAILED_TEXT", "unknownResultMark", "outside_source", "HTTP <status>", "nenolasīti ieraksti"]) assert.ok(VOCABULARY_MARKDOWN.includes(word), word);
  });

  test("the vocabulary, the raw-error-text warning, NODE_ENV and the npm-copy label are in the bundle", async () => {
    const files = unzip((await createDiagnosticsBundle(exportOptions())).zip);
    const markdown = files.get("MANIFEST.md")!.toString("utf8");
    assert.ok(markdown.includes("Proposal kinds"));
    assert.ok(markdown.includes("may name file paths"));
    assert.ok(markdown.includes("Installed npm copy"));
    const manifest = JSON.parse(files.get("manifest.json")!.toString("utf8"));
    assert.ok(manifest.environment.some((entry: { name: string; kind: string }) => entry.name === "NODE_ENV" && entry.kind === "setting"));
    assert.ok("installedNpmCopy" in manifest.package);
  });
});
