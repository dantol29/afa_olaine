import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmodSync, copyFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

import { SCHEMA_STATEMENTS, SCHEMA_VERSION } from "@olaine/database-1.0.0/schema-sql";

import { runOperation, sha256 } from "./db-ops.mjs";
import { buildTranslate } from "./translate/build.mjs";
import { runTranslate } from "./translate/cli.mjs";
import { recogniseSchema } from "./translate/old-schema.mjs";
import { answersTemplate, buildQuestions, findAnswerProblems, TEAM_GENDERS } from "./translate/questions.mjs";
import { buildReference, isoBirthdate } from "./translate/reference.mjs";
import { reconcile } from "./translate/reconcile.mjs";

const projectRoot = fileURLToPath(new URL("../", import.meta.url));
const OLD_SCHEMA_SQL = readFileSync(path.join(projectRoot, "test", "fixtures", "schema-0.1.5.sql"), "utf8");

/** A database of the old schema as production has it: 0.1.5 plus the futsal column, a futsal team and two coaches. */
function createOldDatabase(file) {
  const database = new DatabaseSync(file);
  database.exec(OLD_SCHEMA_SQL);
  database.exec(`
    ALTER TABLE site_settings ADD COLUMN futsal_description TEXT;
    INSERT INTO teams (id, name, is_main, is_futsal, sort, created_at) VALUES (3, 'Example Futsal', 0, 1, 2, 1767225600000);
    INSERT INTO coaches (id, name, position, license, authority, created_at) VALUES (1, 'Example Head Coach', 'Galvenais treneris', 'UEFA A', 'LFF', 1767225600000),
      (2, 'Example Goalkeeping Coach', 'Treneris', 'UEFA C', 'LFF', 1767225600000);
    INSERT INTO coach_teams (coach_id, team_id) VALUES (1, 1);
    -- The old admin stores dates of birth as DD.MM.YYYY. (src/lib/birthdate.ts); the shared fixture has ISO dates.
    UPDATE players SET birthdate = '01.01.2000.' WHERE id = 1;
    UPDATE players SET birthdate = '01.05.2011.' WHERE id = 2;
    INSERT INTO site_settings (id, legal_name, legal_address, reg_nr, bank_name, bank_account, bank_code, stadium_address, phone, email,
      sakumlapas_atteli, futsal_description, updated_at)
      VALUES (1, 'Example Club', 'Example Street 1', '40000000000', 'Example Bank', 'LV00EXMP0000000000000', 'EXMPLV2X', 'Example Stadium',
      '+371 20000000', 'club@example.lv', NULL, '', 1767225600000);
  `);
  database.close();
}

function scratch(prefix) {
  return realpathSync(mkdtempSync(path.join(tmpdir(), prefix)));
}

function filledAnswers(questions) {
  const template = answersTemplate(questions);
  for (const question of template.questions) {
    if (question.kind === "team-gender") question.answer = "male";
    if (question.kind === "main-team") question.answer = question.input.teams[0]?.id ?? "none";
    if (question.kind === "coach-without-team") question.answer = "whole-club";
    if (question.kind === "seasons") {
      question.answer = { football: { create: ["2026"], current: "2026", rosters: "2026" }, futsal: { create: ["2026/27"], current: "2026/27", rosters: "2026/27" } };
    }
  }
  return template;
}

test("the old schema is recognised by its tables and columns, whatever their order; other databases are refused", () => {
  const dir = scratch("translate-schema-");
  try {
    const open = (name) => new DatabaseSync(path.join(dir, name));
    createOldDatabase(path.join(dir, "old.db"));
    assert.deepEqual(recogniseSchema(open("old.db")), { kind: "old" });

    // Production grew by ALTER TABLE: the same columns in another order and without NOT NULL on the key still count.
    const reordered = open("old.db");
    reordered.exec("CREATE TABLE teams_new (sort INTEGER NOT NULL, is_futsal INTEGER NOT NULL, id INTEGER PRIMARY KEY, name TEXT NOT NULL, "
      + "group_photo_url TEXT, is_main INTEGER NOT NULL, created_at INTEGER NOT NULL); DROP TABLE teams; ALTER TABLE teams_new RENAME TO teams;");
    assert.deepEqual(recogniseSchema(reordered), { kind: "old" });

    const withoutFutsal = open("no-futsal.db");
    withoutFutsal.exec(OLD_SCHEMA_SQL);
    assert.deepEqual(recogniseSchema(withoutFutsal), { kind: "unknown", problems: ["site_settings: missing column(s) futsal_description."] });

    const extra = open("extra.db");
    extra.exec(`${OLD_SCHEMA_SQL} ALTER TABLE site_settings ADD COLUMN futsal_description TEXT; CREATE TABLE notes (id INTEGER);`);
    assert.deepEqual(recogniseSchema(extra).problems, ["Unknown table(s): notes."]);

    assert.equal(recogniseSchema(open("empty.db")).kind, "empty");

    const translated = open("new.db");
    for (const statement of SCHEMA_STATEMENTS) translated.exec(statement);
    translated.exec(`PRAGMA user_version = ${SCHEMA_VERSION}`);
    assert.match(recogniseSchema(translated).problems[0], /already has schema 1\.0\.0/);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test("answers apply only to the questions they were given for; a changed score does not matter", () => {
  const dir = scratch("translate-answers-");
  try {
    const file = path.join(dir, "old.db");
    createOldDatabase(file);
    const database = new DatabaseSync(file);
    const questions = buildQuestions(database);
    assert.deepEqual(questions.map((question) => question.id), [
      "team-gender:1", "team-gender:2", "team-gender:3", "main-team:football", "main-team:futsal", "seasons", "coach-without-team:2",
    ]);
    assert.deepEqual(TEAM_GENDERS, ["male", "female", "mixed"]);

    assert.deepEqual(findAnswerProblems(questions, answersTemplate(questions)).length, questions.length);
    const answers = filledAnswers(questions);
    assert.deepEqual(findAnswerProblems(questions, answers), []);

    // A score of an old game is no input of any question.
    database.exec("UPDATE games SET home_score = home_score + 5");
    assert.deepEqual(findAnswerProblems(buildQuestions(database), answers), []);

    // The same team number with another name: both questions built on it no longer apply.
    database.exec("UPDATE teams SET name = 'Renamed Team' WHERE id = 2");
    const renamed = findAnswerProblems(buildQuestions(database), answers);
    assert.equal(renamed.length, 2);
    assert.match(renamed[0], /team-gender:2 is based on other data now.*Example U15.*Renamed Team/);
    assert.match(renamed[1], /main-team:football is based on other data now/);
    database.exec("UPDATE teams SET name = 'Example U15' WHERE id = 2");

    // Moved to futsal, and a coach who got a team: the questions change shape or disappear.
    database.exec("UPDATE teams SET is_futsal = 1 WHERE id = 2");
    assert.ok(findAnswerProblems(buildQuestions(database), answers).some((problem) => /team-gender:2 is based on other data now/.test(problem)));
    database.exec("UPDATE teams SET is_futsal = 0 WHERE id = 2; INSERT INTO coach_teams (coach_id, team_id) VALUES (2, 2)");
    assert.deepEqual(findAnswerProblems(buildQuestions(database), answers), [
      "Question coach-without-team:2 in the answers file is no longer asked: the data it was based on is gone or changed.",
    ]);
    database.exec("DELETE FROM coach_teams WHERE coach_id = 2");

    const answerOf = (id, value) => ({ ...answers, questions: answers.questions.map((question) => (question.id === id ? { ...question, answer: value } : question)) });
    assert.match(findAnswerProblems(questions, answerOf("team-gender:1", "boys"))[0], /team-gender:1: expected one of male, female, mixed/);
    assert.deepEqual(findAnswerProblems(questions, answerOf("main-team:futsal", "none")), []);
    assert.match(findAnswerProblems(questions, answerOf("main-team:futsal", 1))[0], /a team of this sport/);
    assert.match(findAnswerProblems(questions, answerOf("seasons", { football: { create: ["2026"], current: "2027", rosters: "2026" }, futsal: { create: ["x"], current: "x", rosters: "x" } }))[0],
      /football: "current" must be one of the created seasons/);
    assert.match(findAnswerProblems(questions, answerOf("coach-without-team:2", "coach"))[0], /expected one of whole-club, none/);
    assert.match(findAnswerProblems(questions, { format: 2, questions: [] })[0], /not format 1/);
    database.close();
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

/** A fake hosting account: the test site with its database, photos and environment; production's data next to it. */
function account() {
  const home = scratch("translate-home-");
  const appRoot = path.join(home, "repositories", "afa_olaine_test");
  mkdirSync(path.join(appRoot, "public", "uploads", "articles"), { recursive: true });
  writeFileSync(path.join(appRoot, "public", "uploads", "articles", "a.jpg"), "photo");
  const dataDir = path.join(home, "afa_olaine_test-data");
  mkdirSync(dataDir);
  const database = path.join(dataDir, "app.db");
  createOldDatabase(database);
  mkdirSync(path.join(home, "afa_olaine-data"));
  createOldDatabase(path.join(home, "afa_olaine-data", "app.db"));
  const env = { CL_APP_ROOT: "repositories/afa_olaine_test", TURSO_DATABASE_URL: `file:${database}`, UPLOADS_DIR: "public/uploads" };
  const copies = path.join(home, "afa_olaine_test-backups");
  const backup = () => runOperation({ operation: "backup", role: "test", env, home, cwd: home });
  const state = () => [database, path.join(home, "afa_olaine-data", "app.db")].map((file) => sha256(file)).join()
    + (existsSync(copies) ? readdirSync(copies).join() : "") + readdirSync(dataDir).join();
  const cleanup = () => {
    for (const entry of readdirSync(home, { withFileTypes: true, recursive: true })) chmodSync(path.join(entry.parentPath, entry.name), 0o755);
    rmSync(home, { recursive: true, force: true });
  };
  return { home, appRoot, dataDir, database, env, copies, backup, state, cleanup };
}

test("on the test site the database must be the site's own, unchanged since a copy of it", () => {
  const site = account();
  try {
    const run = (options) => runTranslate({ command: "check", role: "test", database: site.database, env: site.env, home: site.home, cwd: site.home, ...options });
    const before = site.state();
    assert.throws(() => run(), /No copy set was made from .*afa_olaine_test-data\/app\.db in its current state.*db-ops\.mjs backup --role test/);
    assert.equal(site.state(), before);

    const copy = site.backup();
    const report = run();
    assert.equal(report.copy.set, copy.set);
    assert.equal(report.role, "test");
    assert.equal(report.database.path, site.database);
    assert.equal(report.schema.version, 1);
    assert.equal(report.questions.length, 7);
    assert.deepEqual(report.lists.manualGames.map((game) => game.key), ["manual-game:2"]);
    assert.deepEqual(report.lists.emblems, []);

    // A write after the copy: the copy no longer shows this file, however fresh it is.
    const database = new DatabaseSync(site.database);
    database.exec("UPDATE players SET name = 'Changed' WHERE id = 1");
    database.close();
    const changed = site.state();
    assert.throws(() => run(), /No copy set was made from .* in its current state/);
    assert.equal(site.state(), changed);
  } finally { site.cleanup(); }
});

test("production, another site's environment, a file outside the data folder, a link or a live journal are refused before reading", () => {
  const site = account();
  try {
    site.backup();
    const before = site.state();
    const run = (options) => runTranslate({ command: "check", role: "test", database: site.database, env: site.env, home: site.home, cwd: site.home, ...options });
    assert.throws(() => run({ role: "prod", database: path.join(site.home, "afa_olaine-data", "app.db") }), /never runs on production/);
    assert.throws(() => run({ env: { ...site.env, CL_APP_ROOT: "repositories/fk_olaine_code" } }), /needs the environment of repositories\/afa_olaine_test; active: repositories\/fk_olaine_code/);
    assert.throws(() => run({ database: path.join(site.home, "afa_olaine-data", "app.db") }), /afa_olaine-data\/app\.db is outside .*afa_olaine_test-data/);
    symlinkSync(path.join(site.home, "afa_olaine-data", "app.db"), path.join(site.dataDir, "linked.db"));
    assert.throws(() => run({ database: path.join(site.dataDir, "linked.db") }), /is outside .*afa_olaine_test-data/);
    rmSync(path.join(site.dataDir, "linked.db"));
    writeFileSync(`${site.database}-journal`, "");
    assert.throws(() => run(), /app\.db-journal exists: stop the application/);
    rmSync(`${site.database}-journal`);
    assert.throws(() => run({ questionsOut: path.join(site.appRoot, "public", "answers.json") }), /inside .*public, which the site serves/);
    assert.equal(site.state(), before);
    assert.equal(existsSync(path.join(site.appRoot, "public", "answers.json")), false);
  } finally { site.cleanup(); }
});

test("translate needs answers that apply and a report file; on the test site it translates the copied database once", () => {
  const site = account();
  try {
    site.backup();
    const base = { role: "test", database: site.database, env: site.env, home: site.home, cwd: site.home };
    const questionsFile = path.join(site.home, "answers.json");
    const checked = runTranslate({ command: "check", questionsOut: questionsFile, referenceOut: path.join(site.home, "reference.json"), ...base });
    assert.equal(checked.reference.players, 2);
    assert.equal(JSON.parse(readFileSync(checked.referenceFile, "utf8")).players.length, 2);
    assert.throws(() => runTranslate({ command: "check", referenceOut: checked.referenceFile, ...base }), /already exists; it is never replaced/);
    assert.throws(() => runTranslate({ command: "check", referenceOut: path.join(site.appRoot, "public", "uploads", "r.json"), ...base }), /which the site serves/);
    assert.throws(() => runTranslate({ command: "check", questionsOut: questionsFile, ...base }), /already exists; it is never replaced/);
    assert.throws(() => runTranslate({ command: "translate", ...base }), /needs the owner's answers/);
    const reportFile = path.join(site.home, "report.json");
    assert.throws(() => runTranslate({ command: "translate", answers: questionsFile, ...base }), /needs a place for its report/);
    assert.throws(() => runTranslate({ command: "translate", answers: questionsFile, reportOut: path.join(site.appRoot, "public", "report.json"), ...base }), /which the site serves/);
    assert.throws(() => runTranslate({ command: "translate", answers: questionsFile, reportOut: reportFile, ...base }), /do not apply[\s\S]*has no answer/);
    const template = JSON.parse(readFileSync(questionsFile, "utf8"));
    writeFileSync(questionsFile, JSON.stringify(filledAnswers(template.questions)));
    const before = site.state();
    assert.equal(runTranslate({ command: "check", answers: questionsFile, ...base }).answers.file, questionsFile);
    assert.equal(site.state(), before);

    const report = runTranslate({ command: "translate", answers: questionsFile, reportOut: reportFile, ...base });
    assert.equal(report.reportFile, reportFile);
    assert.deepEqual(JSON.parse(readFileSync(reportFile, "utf8")).translated.pairs.teams, [[1, 1], [3, 2], [2, 3]]);
    const translated = new DatabaseSync(site.database, { readOnly: true });
    assert.equal(translated.prepare("PRAGMA user_version").get().user_version, SCHEMA_VERSION);
    translated.close();
    assert.notEqual(report.after.sha256, report.database.sha256);
    // Only the database changed: no copy was taken or removed, and no journal stayed behind.
    assert.deepEqual(readdirSync(site.dataDir), ["app.db"]);
    // The copy shows the old file, not the translated one: a second run needs a new copy (and then meets schema 1.0.0).
    assert.throws(() => runTranslate({ command: "translate", answers: questionsFile, reportOut: path.join(site.home, "again.json"), ...base }), /No copy set was made from/);
  } finally { site.cleanup(); }
});

test("locally only working copies in .local are translated, and never with a hosting environment", () => {
  const dir = path.join(projectRoot, ".local", "translate-test");
  rmSync(dir, { recursive: true, force: true });
  mkdirSync(dir, { recursive: true });
  const home = scratch("translate-local-home-");
  try {
    const file = path.join(dir, "copy.db");
    createOldDatabase(file);
    const run = (options) => runTranslate({ command: "check", role: "local", database: file, env: {}, home, cwd: projectRoot, ...options });
    assert.equal(run().copy, null);
    assert.throws(() => run({ env: { CL_APP_ROOT: "repositories/afa_olaine_test" } }), /hosting environment is active/);
    const outside = path.join(home, "copy.db");
    createOldDatabase(outside);
    assert.throws(() => run({ database: outside }), /is outside .*\.local, the only folder role local translates in/);
    mkdirSync(path.join(home, "nodevenv"));
    assert.throws(() => run(), /this is the hosting account/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
    rmSync(home, { recursive: true, force: true });
  }
});

test("the bundle runs on bare Node from an empty folder, with schema 1.0.0 built in", async () => {
  const site = account();
  const bundleDir = scratch("translate-bundle-");
  try {
    const { outfile, builtFrom, externals } = await buildTranslate({ outfile: path.join(bundleDir, "translate-db.mjs") });
    assert.ok(externals.every((name) => name.startsWith("node:")), externals.join());
    assert.match(builtFrom.sha256, /^[0-9a-f]{64}$/);
    site.backup();
    const emptyFolder = path.join(bundleDir, "run");
    mkdirSync(emptyFolder);
    // Only what the host gives: its environment variables, no NODE_OPTIONS, no tsx, no node_modules anywhere near.
    const result = spawnSync(process.execPath, [outfile, "check", "--role", "test", "--database", site.database], {
      cwd: emptyFolder,
      env: { HOME: site.home, PATH: process.env.PATH, ...site.env },
      encoding: "utf8",
    });
    assert.equal(result.status, 0, result.stderr);
    const report = JSON.parse(result.stdout);
    assert.equal(report.schema.builtFrom.sha256, builtFrom.sha256);
    assert.equal(report.schema.statements, SCHEMA_STATEMENTS.length);
    assert.match(result.stderr, /Checks passed: 7 question\(s\)/);

    // The translation itself, with the site's club page parser built in, under bare Node.
    const answersFile = path.join(site.home, "answers.json");
    writeFileSync(answersFile, JSON.stringify(filledAnswers(report.questions)));
    const translated = spawnSync(process.execPath, [outfile, "translate", "--role", "test", "--database", site.database, "--answers", answersFile, "--report-out", path.join(site.home, "report.json")], {
      cwd: emptyFolder, env: { HOME: site.home, PATH: process.env.PATH, ...site.env }, encoding: "utf8",
    });
    assert.equal(translated.status, 0, translated.stderr);
    assert.match(translated.stderr, /Translated to schema 1\.0\.0 and reconciled/);
    const handle = new DatabaseSync(site.database, { readOnly: true });
    assert.equal(handle.prepare("PRAGMA user_version").get().user_version, SCHEMA_VERSION);
    handle.close();
    const decisions = spawnSync(process.execPath, [outfile, "pre-snapshot", "--role", "test", "--database", site.database, "--decisions-out", path.join(site.home, "decisions.json")], {
      cwd: emptyFolder, env: { HOME: site.home, PATH: process.env.PATH, ...site.env }, encoding: "utf8",
    });
    assert.equal(decisions.status, 0, decisions.stderr);
    assert.equal(JSON.parse(readFileSync(path.join(site.home, "decisions.json"), "utf8")).items.length, 1);

    // db-ops is built in too, but its own command line stays off: a bundled run never acts on db-ops arguments.
    const dbOps = spawnSync(process.execPath, [outfile, "backup", "--role", "test"], { cwd: emptyFolder, env: { HOME: site.home, PATH: process.env.PATH, ...site.env }, encoding: "utf8" });
    assert.equal(dbOps.status, 1);
    assert.match(dbOps.stderr, /Unknown command "backup"/);
    assert.deepEqual(readdirSync(site.copies).length, 1);
  } finally {
    site.cleanup();
    rmSync(bundleDir, { recursive: true, force: true });
  }
});

test("the reference describes the old database by what survives the translation, read with its own queries", () => {
  const dir = scratch("translate-reference-");
  try {
    const file = path.join(dir, "old.db");
    createOldDatabase(file);
    const database = new DatabaseSync(file);
    const longCaption = "x".repeat(300);
    const page = JSON.stringify({
      version: 1, layout: "sidebar",
      photos: [{ src: "/uploads/pages/a.jpg", alt: "A", caption: longCaption }, { src: "//evil.example/b.jpg" }, ...Array.from({ length: 6 }, (_, index) => ({ src: `/uploads/pages/${index}.jpg` }))],
      actions: [{ label: "Tabula", href: "https://example.lv/", style: "outline", newTab: true }, { label: "", href: "/klubs/x" }, { label: "Script", href: "javascript:alert(1)" }],
    });
    database.exec(`
      UPDATE players SET birthdate = '01.05.2011.', photo_url = '/uploads/players/shared.png' WHERE id = 2;
      UPDATE players SET birthdate = '2000-01-01', photo_url = '/uploads/players/shared.png' WHERE id = 1;
      UPDATE teams SET group_photo_url = '/uploads/teams/first.jpg' WHERE id = 1;
      UPDATE league_sources SET logo_url = '/uploads/leagues/emblem.png' WHERE id = 1;
      INSERT INTO player_teams (player_id, team_id, goals) VALUES (2, 3, 0);
      INSERT INTO articles (id, slug, title, excerpt, date, category, team_id, image, author_coach_id, body, highlights, created_at)
        VALUES (7, 'first-win', 'First win', 'Short', '2026-12-06', 'Spēles', 3, '/uploads/articles/cover.jpg', 1, '<p>Text</p>',
        '/uploads/articles/g1.jpg' || char(10) || '/uploads/articles/cover.jpg', 1767225600000);
      INSERT INTO events (id, title, date, start_time, end_time, location, gallery, created_at)
        VALUES (4, 'Camp', '2026-07-01', '10:00', '12:00', 'Sports hall', '/uploads/events/e1.jpg', 1767225600000);
      INSERT INTO event_teams (event_id, team_id) VALUES (4, 2), (4, 1);
      INSERT INTO events (id, title, date, start_time, end_time, location, created_at) VALUES (9, 'Removed', '2026-01-01', '10:00', '11:00', 'x', 1);
      DELETE FROM events WHERE id = 9;
      INSERT INTO training_locations (name, created_at) VALUES ('Sports hall', 1), ('Stadium', 1);
      DROP INDEX teams_name_unique; -- old databases have it; the reference must not rely on it
      INSERT INTO teams (id, name, is_main, is_futsal, sort, created_at) VALUES (4, 'Example U15', 0, 1, 3, 1767225600000);
      INSERT INTO club_pages (id, title, slug, description, body, images, display_order, is_published, created_at, updated_at)
        VALUES (2, 'Futsal', 'futsal', 'About', '<p>Page</p>', '${page}', 0, 1, 1, 1),
               (3, 'Old', 'old', 'Old', '', '/uploads/pages/l1.jpg' || char(10) || 'not-a-photo', 1, 0, 1, 1),
               (4, 'Broken', 'broken', 'Broken', '', '{not json', 2, 0, 1, 1);
    `);
    const reference = buildReference(database);

    assert.equal(isoBirthdate("20.06.2009."), "2009-06-20");
    assert.equal(isoBirthdate("31.02.2009."), null);
    const [forward, keeper] = reference.players;
    assert.equal(keeper.birthdate, "2011-05-01");
    assert.deepEqual(keeper.teams, ["Example Futsal", "Example U15"]);
    assert.equal(forward.birthdate, null);

    assert.deepEqual(reference.articles.find((article) => article.id === 7), {
      id: 7, slug: "first-win", title: "First win", date: "2026-12-06", category: "Spēles", excerpt: "Short", team: "Example Futsal",
      author: "Example Head Coach", cover: "/uploads/articles/cover.jpg", gallery: ["/uploads/articles/g1.jpg", "/uploads/articles/cover.jpg"],
      body: reference.articles.find((article) => article.id === 7).body,
    });
    assert.deepEqual(reference.events.map((event) => [event.id, event.venue, event.teams]), [[4, "Sports hall", ["Example First Team", "Example U15"]]]);
    assert.deepEqual(reference.venues, ["Sports hall", "Stadium"]);
    assert.deepEqual(reference.emblems, [{ league: "Example League", photo: "/uploads/leagues/emblem.png" }]);

    // Counters: events lost their last record but keep 9; polls never had one and stay 0.
    assert.equal(reference.counters.events, 9);
    assert.equal(reference.counters.polls, 0);
    assert.equal(reference.counters.articles, 7);

    // One address used twice is one photo with two uses; every owner is named.
    assert.ok(reference.photos.owners.some((use) => use.owner === "player 1 Example Forward" && use.src === "/uploads/players/shared.png"));
    assert.equal(reference.photos.owners.filter((use) => use.src === "/uploads/players/shared.png").length, 2);
    assert.equal(reference.photos.owners.filter((use) => use.src === "/uploads/articles/cover.jpg").length, 2);
    assert.equal(reference.photos.addresses.length, new Set(reference.photos.owners.map((use) => use.src)).size);
    assert.equal(reference.photos.uses, reference.photos.owners.length);

    const media = reference.clubPages.find((item) => item.id === 2).media;
    assert.equal(media.photos[0].caption.length, 240);
    // As on the old site: the unreadable second photo is dropped first, so the 7th by position is still shown; the 8th is not.
    assert.deepEqual(media.photos.map((photo) => photo.kept), [true, false, true, true, true, true, true, false]);
    assert.deepEqual(media.actions.map((action) => action.kept), [true, false, false]);
    assert.equal(reference.clubPages.find((item) => item.id === 3).media.format, "lines");
    assert.equal(reference.clubPages.find((item) => item.id === 4).media.format, "unreadable");
    assert.deepEqual(reference.unrecognised.map((item) => `${item.where}: ${item.reason}`), [
      "team Example U15: two or more teams have this name",
      'player 1 Example Forward: date of birth "2000-01-01" is not DD.MM.YYYY.',
      "club page 2 photo 2: not a valid photo",
      "club page 2 photo 8: more than six photos",
      "club page 2 photo 1: alt or caption longer than allowed, shortened",
      "club page 2 button 2: not a valid button",
      "club page 2 button 3: not a valid button",
      "club page 3 photo 2: not a valid photo",
      "club page 4 media: unreadable JSON",
    ]);
    // Manual games are not carried over; the owner gets them as a list (the fixture has one).
    assert.deepEqual(reference.notCarried.manualGames.map((game) => [game.id, game.home, game.away]), [[2, "Example U15", "Example Friends"]]);
    database.close();
  } finally { rmSync(dir, { recursive: true, force: true }); }

  // Independent of the translation: the reference imports nothing but Node itself.
  const source = readFileSync(path.join(projectRoot, "scripts", "translate", "reference.mjs"), "utf8");
  assert.deepEqual([...source.matchAll(/^import .* from "([^"]+)";$/gm)].map((match) => match[1]), ["node:crypto"]);
});

/** Content the plain fixture lacks: an article, events, galleries, club pages of every format, partners, polls, photos. */
function addContent(file) {
  const database = new DatabaseSync(file);
  const page = JSON.stringify({
    version: 1, layout: "sidebar",
    photos: [{ src: "/uploads/pages/a.jpg", alt: "A", caption: "c".repeat(300) }, { src: "//evil.example/b.jpg" }, ...Array.from({ length: 6 }, (_, index) => ({ src: `/uploads/pages/${index}.jpg` }))],
    actions: [{ label: "Rules", href: "/uploads/docs/rules.pdf", style: "outline", newTab: true }, { label: "Script", href: "javascript:alert(1)" }],
  });
  database.exec(`
    UPDATE players SET photo_url = '/uploads/players/shared.png' WHERE id IN (1, 2);
    UPDATE players SET number = 9, position = 'Uzbrucējs' WHERE id = 1;
    UPDATE teams SET group_photo_url = '/uploads/teams/first.jpg' WHERE id = 1;
    UPDATE coaches SET photo_url = 'https://example.lv/coach.png' WHERE id = 1;
    UPDATE league_sources SET logo_url = '/uploads/leagues/emblem.png' WHERE id = 1;
    UPDATE site_settings SET sakumlapas_atteli = '/uploads/home/1.jpg' || char(10) || '/uploads/players/shared.png', futsal_description = '<p>Futsal</p>';
    INSERT INTO player_teams (player_id, team_id, goals) VALUES (2, 3, 0);
    INSERT INTO articles (id, slug, title, excerpt, date, category, team_id, image, author_coach_id, body, highlights, created_at)
      VALUES (7, 'first-win', 'First win', 'Short', '2026-12-06', 'Spēles', 2, '/uploads/articles/cover.jpg', 2, '<p>Text</p>',
      '/uploads/articles/g1.jpg' || char(10) || '/uploads/articles/cover.jpg', 1767225600000),
      (8, 'second', 'Second', 'Short', '2026-12-07', 'Klubs', NULL, '/uploads/articles/g1.jpg', 1, '<p>More</p>', NULL, 1767225600000);
    INSERT INTO events (id, title, date, start_time, end_time, location, image, gallery, created_at)
      VALUES (4, 'Camp', '2026-07-01', '10:00', '12:00', 'Sports hall', '/uploads/events/cover.jpg', '/uploads/events/e1.jpg', 1767225600000);
    INSERT INTO event_teams (event_id, team_id) VALUES (4, 2), (4, 3);
    INSERT INTO events (id, title, date, start_time, end_time, location, created_at) VALUES (9, 'Removed', '2026-01-01', '10:00', '11:00', 'x', 1);
    DELETE FROM events WHERE id = 9;
    INSERT INTO training_locations (name, created_at) VALUES ('Stadium', 1);
    INSERT INTO club_pages (id, title, slug, description, body, images, display_order, is_published, created_at, updated_at)
      VALUES (2, 'Futsal', 'futsal', 'About', '<p>Page</p>', '${page}', 0, 1, 1, 2),
             (3, 'Old', 'old', 'Old', '', '/uploads/pages/l1.jpg' || char(10) || 'not-a-photo', 1, 0, 1, 2),
             (4, 'Broken', 'broken', 'Broken', '', '{not json', 2, 0, 1, 2);
    INSERT INTO partners (id, name, logo_url, logo_width, logo_height, size, needs_white, website_url, created_at)
      VALUES (5, 'Example Partner', '/uploads/partners/p.png', 300, 200, 'sm', 1, 'https://example.lv', 1);
    INSERT INTO polls (id, question, created_at) VALUES (3, 'Best?', 1);
    INSERT INTO poll_options (id, poll_id, label, votes, created_at) VALUES (1, 3, 'Yes', 4, 1);
  `);
  database.close();
}

/** A rich old database in .local with its filled answers; role local needs no copy record. */
function localCase(name) {
  const dir = path.join(projectRoot, ".local", `translate-test-${name}`);
  rmSync(dir, { recursive: true, force: true });
  mkdirSync(dir, { recursive: true });
  const database = path.join(dir, "app.db");
  createOldDatabase(database);
  addContent(database);
  const handle = new DatabaseSync(database, { readOnly: true });
  const answers = filledAnswers(buildQuestions(handle));
  handle.close();
  // The futsal team is not the main one, and only the football main team is answered.
  answers.questions.find((question) => question.id === "main-team:futsal").answer = "none";
  answers.questions.find((question) => question.id === "team-gender:2").answer = "female";
  const answersFile = path.join(dir, "answers.json");
  writeFileSync(answersFile, JSON.stringify(answers));
  const run = (options = {}) => runTranslate({
    command: "translate", role: "local", database, answers: answersFile, reportOut: path.join(dir, `report-${Math.random()}.json`),
    env: {}, home: dir, cwd: projectRoot, now: 1800000000000, ...options,
  });
  return { dir, database, run, cleanup: () => rmSync(dir, { recursive: true, force: true }) };
}

const tableSql = (file) => {
  const handle = new DatabaseSync(file, { readOnly: true });
  const rows = handle.prepare("SELECT type, name, sql FROM sqlite_master WHERE name NOT LIKE 'sqlite\\_%' ESCAPE '\\' ORDER BY type, name").all();
  handle.close();
  return rows.map((row) => `${row.type} ${row.name} ${row.sql}`);
};

test("the translation carries every value over, keeps public numbers and counters, and reconciles", () => {
  const work = localCase("full");
  try {
    const report = work.run();
    assert.deepEqual(report.translated.pairs.teams, [[1, 1], [2, 2], [3, 3]]);
    assert.deepEqual(report.translated.pairs.players, [[1, 1], [2, 2]]);
    const database = new DatabaseSync(work.database, { readOnly: true });
    const all = (sql) => database.prepare(sql).all().map((row) => ({ ...row }));
    assert.equal(database.prepare("PRAGMA user_version").get().user_version, 1);
    assert.deepEqual(all("PRAGMA foreign_key_check"), []);

    // The same tables, indexes and constraints as a fresh install of schema 1.0.0.
    const fresh = path.join(work.dir, "fresh.db");
    const install = new DatabaseSync(fresh);
    for (const statement of SCHEMA_STATEMENTS) install.exec(statement);
    install.close();
    assert.deepEqual(tableSql(work.database), tableSql(fresh));

    assert.deepEqual(all("SELECT id, key, name, description, main_team_id, current_season_id FROM sports ORDER BY id"), [
      { id: 1, key: "football", name: "Futbols", description: null, main_team_id: 1, current_season_id: 1 },
      { id: 2, key: "futsal", name: "Futzāls", description: "<p>Futsal</p>", main_team_id: null, current_season_id: 2 },
    ]);
    assert.deepEqual(all("SELECT id, sport_id, name, gender, sort, is_active FROM teams ORDER BY id"), [
      { id: 1, sport_id: 1, name: "Example First Team", gender: "male", sort: 0, is_active: 1 },
      { id: 2, sport_id: 1, name: "Example U15", gender: "female", sort: 1, is_active: 1 },
      { id: 3, sport_id: 2, name: "Example Futsal", gender: "male", sort: 2, is_active: 1 },
    ]);
    assert.deepEqual(all("SELECT name, birthdate, status, is_visible, number, position FROM players ORDER BY id"), [
      { name: "Example Forward", birthdate: "2000-01-01", status: "active", is_visible: 1, number: 9, position: "Uzbrucējs" },
      { name: "Example Keeper", birthdate: "2011-05-01", status: "active", is_visible: 1, number: null, position: null },
    ]);
    // Football rosters copy the player's number and position; futsal rosters have neither.
    assert.deepEqual(all("SELECT player_id, team_id, s.name AS season, number, position FROM team_rosters r JOIN seasons s ON s.id = r.season_id ORDER BY r.id"), [
      { player_id: 1, team_id: 1, season: "2026", number: 9, position: "Uzbrucējs" },
      { player_id: 2, team_id: 2, season: "2026", number: null, position: null },
      { player_id: 2, team_id: 3, season: "2026/27", number: null, position: null },
    ]);
    assert.deepEqual(all("SELECT s.name, s.description, r.name AS role, p.team_id FROM staff s JOIN staff_positions p ON p.staff_id = s.id JOIN staff_roles r ON r.id = p.role_id ORDER BY s.id"), [
      { name: "Example Head Coach", description: "<p>Licence: UEFA A (LFF)</p>", role: "Galvenais treneris", team_id: 1 },
      { name: "Example Goalkeeping Coach", description: "<p>Licence: UEFA C (LFF)</p>", role: "Treneris", team_id: null },
    ]);

    // Public numbers stay; counters stay even after the last event was deleted and for a table that never had records.
    assert.deepEqual(all("SELECT id, slug, author_staff_id, team_id FROM articles ORDER BY id"), [
      { id: 7, slug: "first-win", author_staff_id: 2, team_id: 2 }, { id: 8, slug: "second", author_staff_id: 1, team_id: null },
    ]);
    assert.deepEqual(all("SELECT name, seq FROM sqlite_sequence WHERE name IN ('articles', 'events', 'club_pages', 'partners', 'polls') ORDER BY name"), [
      { name: "articles", seq: 8 }, { name: "club_pages", seq: 4 }, { name: "events", seq: 9 }, { name: "partners", seq: 5 }, { name: "polls", seq: 3 },
    ]);
    assert.deepEqual(all("SELECT e.id, v.name AS venue FROM events e JOIN venues v ON v.id = e.venue_id"), [{ id: 4, venue: "Sports hall" }]);
    assert.deepEqual(all("SELECT name FROM venues ORDER BY id").map((row) => row.name), ["Stadium", "Sports hall"]);

    // Every photo field is a reference into photos, one row per address; a button's link is no photo.
    const urls = all("SELECT url FROM photos").map((row) => row.url);
    assert.equal(new Set(urls).size, urls.length);
    assert.equal(urls.filter((url) => url === "/uploads/players/shared.png").length, 1);
    assert.ok(urls.includes("/uploads/leagues/emblem.png"));
    assert.ok(!urls.includes("/uploads/docs/rules.pdf"));
    assert.deepEqual(all("SELECT url, width, height FROM photos WHERE url LIKE '%partners%'"), [{ url: "/uploads/partners/p.png", width: 300, height: 200 }]);
    assert.deepEqual(all("SELECT href FROM club_page_actions"), [{ href: "/uploads/docs/rules.pdf" }]);
    const textColumns = all("SELECT m.name AS tbl, p.name AS col FROM sqlite_master m JOIN pragma_table_info(m.name) p WHERE m.type = 'table' AND lower(p.type) = 'text' AND m.name NOT IN ('photos', 'audit_log', 'club_page_actions')");
    assert.ok(textColumns.length > 50, `only ${textColumns.length} text columns found`);
    for (const { tbl, col } of textColumns) {
      const found = database.prepare(`SELECT COUNT(*) AS n FROM "${tbl}" WHERE "${col}" LIKE '/uploads/%' OR "${col}" LIKE 'http%.png'`).get().n;
      assert.equal(found, 0, `${tbl}.${col} holds a photo address as text`);
    }

    // Club pages: the strict reading keeps what the old site showed and lists the rest.
    assert.deepEqual(all("SELECT club_page_id, position, alt, length(caption) AS caption FROM club_page_photos WHERE club_page_id = 2 ORDER BY position").map((row) => row.position), [0, 1, 2, 3, 4, 5]);
    assert.deepEqual(all("SELECT id, layout FROM club_pages ORDER BY id"), [{ id: 2, layout: "sidebar" }, { id: 3, layout: "sidebar" }, { id: 4, layout: "gallery" }]);
    assert.deepEqual(report.translated.losses.map((loss) => `${loss.where}: ${loss.reason}`), [
      "club page 2 photo 2: not a valid photo: no photo address",
      "club page 2 photo 8: more than six photos",
      "club page 2 photo 1: alt or caption longer than allowed, shortened",
      "club page 2 button 2: not a valid button: Pogai norādi derīgu saiti: https://…, /klubs/…, mailto:… vai tel:…",
      "club page 3 photo 2: not a valid photo: no photo address",
      "club page 4 media: unreadable JSON",
    ]);

    // One journal row for the migration, carrying the losses so they survive a lost report.
    const [journal] = all("SELECT actor, table_name, record_key, action, after_json FROM audit_log");
    assert.equal(journal.actor, "system");
    assert.equal(JSON.parse(journal.after_json).losses.length, 6);
    assert.deepEqual(all("SELECT question FROM polls"), [{ question: "Best?" }]);
    database.close();

    // A second translation meets schema 1.0.0 and refuses without writing.
    const before = sha256(work.database);
    assert.throws(() => work.run(), /already has schema 1\.0\.0/);
    assert.equal(sha256(work.database), before);
  } finally { work.cleanup(); }
});

test("a failure in the middle, a broken reference at the end or a wrong pairing leaves the old database as it was", () => {
  const work = localCase("rollback");
  try {
    const before = sha256(work.database);
    const sqlBefore = tableSql(work.database);
    const failures = [
      [{ afterInsert: (table) => { if (table === "players") throw new Error("disk full"); } }, /disk full/],
      [{ afterInsert: (table, handle) => { if (table === "articles") handle.exec("UPDATE articles SET team_id = 999 WHERE id = 7"); } }, /Broken references after the translation: articles/],
      // Valid references, wrong data: the article is tied to the other coach. Only the reconciliation sees it.
      [{ afterInsert: (table, handle) => { if (table === "articles") handle.exec("UPDATE articles SET author_staff_id = 1 WHERE id = 7"); } }, /does not match the old one[\s\S]*article 7/],
      [{ afterInsert: (table, handle) => { if (table === "teams") handle.exec("UPDATE teams SET gender = 'mixed' WHERE id = 2"); } }, /team 2 Example U15 gender/],
    ];
    for (const [hooks, message] of failures) {
      assert.throws(() => work.run({ hooks }), message);
      assert.equal(sha256(work.database), before);
      assert.deepEqual(tableSql(work.database), sqlBefore);
      const handle = new DatabaseSync(work.database, { readOnly: true });
      assert.equal(handle.prepare("PRAGMA user_version").get().user_version, 0);
      handle.close();
      assert.deepEqual(readdirSync(work.dir).filter((name) => name.startsWith("report-")), []);
    }

    // A value that cannot be carried over refuses before any write.
    const handle = new DatabaseSync(work.database);
    handle.exec("UPDATE players SET birthdate = '31.02.2011.' WHERE id = 2");
    handle.close();
    const changed = sha256(work.database);
    assert.throws(() => work.run(), /cannot be carried over[\s\S]*player 2 Example Keeper: date of birth "31\.02\.2011\."/);
    assert.equal(sha256(work.database), changed);
  } finally { work.cleanup(); }
});

test("a table whose records were all deleted keeps its counter; the owner's list of losses must be complete", () => {
  const work = localCase("counters");
  try {
    const handle = new DatabaseSync(work.database);
    handle.exec("DELETE FROM event_teams; DELETE FROM events; DELETE FROM poll_options; DELETE FROM polls");
    handle.close();
    const oldCopy = path.join(work.dir, "old.db");
    copyFileSync(work.database, oldCopy);
    const report = work.run();

    const database = new DatabaseSync(work.database, { readOnly: true });
    assert.equal(database.prepare("SELECT COUNT(*) AS n FROM events").get().n, 0);
    assert.deepEqual(database.prepare("SELECT name, seq FROM sqlite_sequence WHERE name IN ('events', 'polls') ORDER BY name").all().map((row) => ({ ...row })),
      [{ name: "events", seq: 9 }, { name: "polls", seq: 3 }]);

    // The reconciliation run directly: it holds with the losses the translation reported, not with one missing.
    const old = new DatabaseSync(oldCopy, { readOnly: true });
    const reference = buildReference(old);
    old.close();
    const answersFile = JSON.parse(readFileSync(path.join(work.dir, "answers.json"), "utf8"));
    const context = { reference, answersFile, pairs: report.translated.pairs };
    assert.deepEqual(reconcile(database, { ...context, losses: report.translated.losses }), []);
    const incomplete = reconcile(database, { ...context, losses: report.translated.losses.slice(1) });
    assert.equal(incomplete.length, 1);
    assert.match(incomplete[0], /^club page losses for the owner/);
    // A page whose edit date was stamped anew does not reconcile either.
    database.close();
    const changed = new DatabaseSync(work.database);
    changed.exec("UPDATE club_pages SET updated_at = 1800000000000 WHERE id = 2");
    assert.match(reconcile(changed, { ...context, losses: report.translated.losses }).join(), /club page 2/);
    changed.close();
  } finally { work.cleanup(); }
});

test("the translation lists manual games, emblems and old links; the check before the snapshot needs every item decided", () => {
  const work = localCase("lists");
  try {
    const old = new DatabaseSync(work.database);
    old.exec(`UPDATE articles SET body = '<p><a href="/komanda/speletaji/2">Keeper</a>, <a href="/komanda/treneri/1">coach</a>, '
      || '<a href="https://afaolaine.lv/kalendars/komanda/3.ics">calendar</a>, <a href="/speles?komanda=2">games</a>, '
      || '<a href="/komanda/speletaji/99">gone</a>, <a href="https://test.afaolaine.lv/jaunumi/x">draft</a>, '
      || '<a href="/speles?sezona=2026&amp;komanda=2">season</a>, <a href="/akademija#team-2">U15</a></p>' WHERE id = 8`);
    old.exec("INSERT INTO games (id, team_id, home_team, away_team, date, start_time, end_time, location, source, created_at) "
      + "VALUES (3, 2, 'Example U15', 'Example Guests', '2026-11-08', '12:00', '13:00', 'Example Hall', 'manual', 1)");
    old.close();
    const answersFile = path.join(work.dir, "answers.json");
    const answers = JSON.parse(readFileSync(answersFile, "utf8"));
    answers.questions.find((question) => question.id === "main-team:futsal").answer = 3;
    writeFileSync(answersFile, JSON.stringify(answers));
    const report = work.run();

    // Teams 3 and 2 swap numbers (the futsal main team comes second), so the suggested addresses differ from the old ones.
    assert.deepEqual(report.translated.lists.manualGames, [{
      key: "manual-game:2", date: "2026-11-08", time: "10:00", home: "Example U15", away: "Example Friends", score: null, place: "Example Hall", team: "Example U15",
    }, {
      key: "manual-game:3", date: "2026-11-08", time: "12:00", home: "Example U15", away: "Example Guests", score: null, place: "Example Hall", team: "Example U15",
    }]);
    assert.deepEqual(report.translated.lists.emblems, [{ key: "emblem:1", league: "Example League", photo: "/uploads/leagues/emblem.png" }]);
    assert.deepEqual(report.translated.lists.oldLinks.map((link) => [link.where, link.found, link.useInstead]), [
      ["article 8 body", "/komanda/speletaji/2", "/speletaji/2"],
      ["article 8 body", "/komanda/speletaji/99", null],
      ["article 8 body", "/komanda/treneri/1", "/vadiba/1"],
      ["article 8 body", "/kalendars/komanda/3.ics", "/kalendars/komanda/2.ics"],
      ["article 8 body", "?komanda=2", "?komanda=3"],
      ["article 8 body", "&amp;komanda=2", "?komanda=3"],
      ["article 8 body", "/akademija#team-2", "/akademija?komanda=3"],
    ]);

    const check = (options) => runTranslate({ command: "pre-snapshot", role: "local", database: work.database, env: {}, home: work.dir, cwd: projectRoot, ...options });
    const before = sha256(work.database);
    const decisionsFile = path.join(work.dir, "decisions.json");
    assert.throws(() => check({}), /needs the owner's decisions/);
    check({ decisionsOut: decisionsFile });
    assert.deepEqual(JSON.parse(readFileSync(decisionsFile, "utf8")).items.map((item) => [item.key, item.decision]), [["manual-game:2", null], ["manual-game:3", null], ["emblem:1", null]]);
    assert.throws(() => check({ decisionsOut: decisionsFile }), /already exists/);

    // Nothing decided yet, and an article still points at the test site.
    assert.throws(() => check({ decisions: decisionsFile }), (error) => {
      assert.deepEqual(error.problems.map((problem) => problem.split(":")[0]), ["article 8 body holds the test site's address test.afaolaine.lv.",
        "Manual game 2026-11-08 Example U15 – Example Friends (manual-game", "Manual game 2026-11-08 Example U15 – Example Guests (manual-game", "Emblem of Example League (emblem"]);
      return true;
    });

    // The owner fixes the text, enters the game again and gives the emblem to a championship.
    const translated = new DatabaseSync(work.database);
    translated.exec(`
      UPDATE articles SET body = replace(replace(body, 'https://test.afaolaine.lv/jaunumi/x', '/jaunumi/x'), '/kalendars/komanda/3.ics', '/kalendars/komanda/2.ics') WHERE id = 8;
      INSERT INTO championships (id, season_id, name, logo_photo_id, created_at) VALUES (1, 1, 'Example League 2026', (SELECT id FROM photos WHERE url = '/uploads/leagues/emblem.png'), 1),
        (2, 1, 'Cup', NULL, 1);
      INSERT INTO entries (id, championship_id, name, created_at) VALUES (1, 1, 'AFA Olaine U15', 1);
      INSERT INTO opponents (id, sport_id, name, created_at) VALUES (1, 1, 'Example Friends', 1);
      INSERT INTO games (id, home_entry_id, away_opponent_id, venue_id, date, start_time, created_at) VALUES (1, 1, 1, 1, '2026-11-08', '10:00', 1),
        (2, 1, 1, 1, '2026-11-09', '10:00', 1), (4, 1, 1, 1, '2026-11-08', '12:00', 1), (5, 1, 1, 1, '2026-11-08', '15:00', 1);
      INSERT INTO sources (id, entry_id, type, created_at) VALUES (1, 1, 'lff', 1);
      INSERT INTO game_sources (game_id, source_id, external_id, last_seen_at, created_at) VALUES (5, 1, '777', 1, 1);
    `);
    translated.close();
    const decide = (game, emblem, secondGame = "skip") => {
      const file = path.join(work.dir, `decisions-${Math.random()}.json`);
      const template = JSON.parse(readFileSync(decisionsFile, "utf8"));
      template.items[0].decision = game;
      template.items[1].decision = secondGame;
      template.items[2].decision = emblem;
      writeFileSync(file, JSON.stringify(template));
      return file;
    };
    const ready = check({ decisions: decide({ enteredAs: 1 }, { championship: 1 }, { enteredAs: 4 }) });
    // Player and coach links are found anew; team links are the translation's list, and the fixed calendar link is not taken
    // for an old one (the new number 2 is not "old team 2").
    assert.deepEqual(ready.oldLinksLeft.map((link) => link.found), ["/komanda/speletaji/2", "/komanda/speletaji/99", "/komanda/treneri/1"]);
    assert.deepEqual(ready.teamLinksToCheck.map((link) => [link.found, link.useInstead]), [
      ["/kalendars/komanda/3.ics", "/kalendars/komanda/2.ics"], ["?komanda=2", "?komanda=3"], ["&amp;komanda=2", "?komanda=3"], ["/akademija#team-2", "/akademija?komanda=3"],
    ]);
    assert.throws(() => check({ decisions: decide({ enteredAs: 1 }, { championship: 1 }, { enteredAs: 1 }) }), /game 1 is already the decision for manual-game:2/);
    assert.throws(() => check({ decisions: decide({ enteredAs: 1 }, { championship: 1 }, { enteredAs: 5 }) }), /game 5 came from a source/);
    assert.ok(check({ decisions: decide("skip", "not-needed") }));
    assert.throws(() => check({ decisions: decide({ enteredAs: 2 }, { championship: 1 }) }), /game 2 is on 2026-11-09, not 2026-11-08/);
    assert.throws(() => check({ decisions: decide({ enteredAs: 7 }, { championship: 1 }) }), /game 7 does not exist/);
    assert.throws(() => check({ decisions: decide("skip", { championship: 2 }) }), /championship 2 has logo none, not \/uploads\/leagues\/emblem\.png/);
    assert.throws(() => check({ decisions: decide("later", "not-needed") }), /manual-game:2\): no decision/);
    const extra = decide("skip", "not-needed");
    const withExtra = JSON.parse(readFileSync(extra, "utf8"));
    withExtra.items.push({ key: "manual-game:5", decision: "skip" });
    writeFileSync(extra, JSON.stringify(withExtra));
    assert.throws(() => check({ decisions: extra }), /names manual-game:5, which is on no list/);

    // The check only reads; an old database has no lists yet.
    const afterChecks = sha256(work.database);
    assert.notEqual(afterChecks, before);
    check({ decisions: decide("skip", "not-needed") });
    assert.equal(sha256(work.database), afterChecks);
    const untranslated = path.join(work.dir, "old.db");
    createOldDatabase(untranslated);
    assert.throws(() => check({ database: untranslated, decisions: extra }), /version mark 0, not 1: translate it first/);
  } finally { work.cleanup(); }
});
