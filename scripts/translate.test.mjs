import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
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

test("translate checks everything, needs answers that apply, and still changes nothing", () => {
  const site = account();
  try {
    site.backup();
    const base = { role: "test", database: site.database, env: site.env, home: site.home, cwd: site.home };
    const questionsFile = path.join(site.home, "answers.json");
    runTranslate({ command: "check", questionsOut: questionsFile, ...base });
    assert.throws(() => runTranslate({ command: "check", questionsOut: questionsFile, ...base }), /already exists; it is never replaced/);
    assert.throws(() => runTranslate({ command: "translate", ...base }), /needs the owner's answers/);
    assert.throws(() => runTranslate({ command: "translate", answers: questionsFile, ...base }), /do not apply[\s\S]*has no answer/);
    const template = JSON.parse(readFileSync(questionsFile, "utf8"));
    writeFileSync(questionsFile, JSON.stringify(filledAnswers(template.questions)));
    const before = site.state();
    assert.equal(runTranslate({ command: "check", answers: questionsFile, ...base }).answers.file, questionsFile);
    assert.throws(() => runTranslate({ command: "translate", answers: questionsFile, ...base }), /All checks passed, but the translation itself is not implemented yet/);
    assert.equal(site.state(), before);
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
