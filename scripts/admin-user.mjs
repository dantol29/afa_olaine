// The server command for the people who sign in to the admin: the first owner, and a way back in when nobody can.
// Plain JavaScript with node: modules only (besides dotenv), so bare Node on the host runs it. See docs/admin-users.md.
//
//   node scripts/admin-user.mjs list
//   node scripts/admin-user.mjs create <login> "<display name>" [--owner]
//   node scripts/admin-user.mjs reset <login>
//   node scripts/admin-user.mjs enable <login>
//   node scripts/admin-user.mjs disable <login>
//
// Before anything it runs the hosting check (scripts/check-hosting-env.mjs) and says which site and database file it
// works on. `create` and `reset` make up a temporary password and print it once; no password is ever an argument.
// admin_users is a service table: nothing here goes into the journal (it would copy password hashes).

import { existsSync, realpathSync } from "node:fs";
import { homedir } from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { fileURLToPath, pathToFileURL } from "node:url";

import { generateTemporaryPassword, hashPassword, isValidLogin, LOGIN_MAX_LENGTH, loginLimitKey, normalizeLogin } from "../src/lib/admin-credentials.mjs";
import { DISPLAY_NAME_MAX_LENGTH, displayNameProblem, isLastEnabledOwner, normalizeDisplayName } from "../src/lib/admin-user-rules.mjs";
import { checkHostingEnv } from "./check-hosting-env.mjs";

const projectRoot = fileURLToPath(new URL("../", import.meta.url));
/** The site may be writing; wait for its lock instead of failing at once. */
const BUSY_TIMEOUT_MS = 10_000;
/** PRAGMA user_version of schema 1.0.0. */
const SCHEMA_VERSION = 1;
const USER_COLUMNS = ["id", "login", "display_name", "email", "password_hash", "role", "must_change_password", "session_version", "is_active", "created_at", "last_login_at"];
const USAGE = 'Usage: node scripts/admin-user.mjs list | create <login> "<display name>" [--owner] | reset <login> | enable <login> | disable <login>';

/** A stop before or instead of a change; the database was left as it was. */
export class Refused extends Error {
  name = "Refused";
}

function parseArguments(args) {
  const [command, ...rest] = args;
  const isOwner = command === "create" && rest.includes("--owner");
  const values = isOwner ? rest.filter((value) => value !== "--owner") : rest;
  const expected = { list: 0, create: 2, reset: 1, enable: 1, disable: 1 }[command];
  if (expected === undefined || values.length !== expected || values.some((value) => value.startsWith("--"))) throw new Refused(USAGE);
  return { command, login: values.length > 0 ? normalizeLogin(values[0]) : null, displayName: normalizeDisplayName(values[1]), isOwner };
}

function databaseFile(root, env) {
  const url = env.TURSO_DATABASE_URL;
  if (!url) {
    throw new Refused("TURSO_DATABASE_URL is not set. On the host activate the site's environment; locally run: "
      + "node scripts/local/run.mjs node scripts/admin-user.mjs …");
  }
  if (!url.startsWith("file:") || url.includes("?")) throw new Refused("TURSO_DATABASE_URL must be a plain local file: path.");
  return path.resolve(root, url.slice("file:".length));
}

function openDatabase(file, readOnly) {
  // SQLite would create an empty file at a mistyped path.
  if (!existsSync(file)) throw new Refused(`No database file at ${file}.`);
  const database = new DatabaseSync(file, { readOnly, timeout: BUSY_TIMEOUT_MS });
  try {
    const version = Number(database.prepare("PRAGMA user_version").get().user_version);
    const columns = database.prepare("SELECT name FROM pragma_table_info('admin_users')").all().map((row) => row.name);
    if (version !== SCHEMA_VERSION || USER_COLUMNS.some((column) => !columns.includes(column))) {
      throw new Refused(`${file} is not a schema 1.0.0 database (user_version ${version}); nothing was changed.`);
    }
    return database;
  } catch (error) {
    database.close();
    throw error;
  }
}

/** One write transaction: what was checked still holds when it is written. */
function inTransaction(database, work) {
  database.exec("BEGIN IMMEDIATE");
  try {
    const result = work();
    database.exec("COMMIT");
    return result;
  } catch (error) {
    database.exec("ROLLBACK");
    throw error;
  }
}

function findUser(database, login) {
  const user = database.prepare("SELECT id, login, role, is_active FROM admin_users WHERE login = ?").get(login);
  if (!user) throw new Refused(`There is no user "${login}".`);
  return user;
}

function listUsers(database, log) {
  const users = database.prepare("SELECT login, display_name, role, is_active, must_change_password, last_login_at FROM admin_users ORDER BY id").all();
  if (users.length === 0) log("No users yet.");
  for (const user of users) {
    log([
      user.login,
      user.display_name,
      user.role,
      user.is_active ? "enabled" : "disabled",
      user.must_change_password ? "temporary password" : "own password",
      user.last_login_at ? `last sign-in ${new Date(Number(user.last_login_at)).toISOString()}` : "never signed in",
    ].join(" | "));
  }
}

function printPassword(password, log) {
  log(`Temporary password (shown only now): ${password}`);
  log("It has to be changed at the first sign-in.");
}

async function createUser(database, { login, displayName, isOwner }, log) {
  if (!isValidLogin(login)) throw new Refused(`A login is 1 to ${LOGIN_MAX_LENGTH} of the characters a–z 0–9 . _ -`);
  const nameProblem = displayNameProblem(displayName);
  if (nameProblem === "empty") throw new Refused("The display name is empty.");
  if (nameProblem) throw new Refused(`The display name is longer than ${DISPLAY_NAME_MAX_LENGTH} characters.`);
  const password = generateTemporaryPassword(login);
  const hash = await hashPassword(password);
  inTransaction(database, () => {
    if (database.prepare("SELECT 1 FROM admin_users WHERE login = ?").get(login)) throw new Refused(`The user "${login}" already exists.`);
    // One owner, also while switched off.
    const owner = isOwner && database.prepare("SELECT login FROM admin_users WHERE role = 'owner'").get();
    if (owner) throw new Refused(`There is already an owner: "${owner.login}".`);
    database.prepare("INSERT INTO admin_users (login, display_name, password_hash, role, must_change_password, session_version, is_active, created_at) "
      + "VALUES (?, ?, ?, ?, 1, 1, 1, ?)").run(login, displayName, hash, isOwner ? "owner" : "admin", Date.now());
  });
  log(`Created "${login}" (${isOwner ? "owner" : "admin"}).`);
  printPassword(password, log);
}

async function resetPassword(database, { login }, env, log) {
  // The lockout of this login is stored under a fingerprint made with the site's secret.
  const limitKey = loginLimitKey("login", login, env.SESSION_SECRET);
  findUser(database, login);
  const password = generateTemporaryPassword(login);
  const hash = await hashPassword(password);
  const user = inTransaction(database, () => {
    const found = findUser(database, login);
    database.prepare("UPDATE admin_users SET password_hash = ?, must_change_password = 1, session_version = session_version + 1 WHERE id = ?")
      .run(hash, found.id);
    database.prepare("DELETE FROM admin_login_limits WHERE key = ?").run(limitKey);
    return found;
  });
  log(`Password of "${login}" reset; the user is signed out everywhere.`);
  if (!user.is_active) log(`"${login}" is still disabled; enable it to let the user sign in.`);
  printPassword(password, log);
}

function setActive(database, { command, login }, log) {
  inTransaction(database, () => {
    const user = findUser(database, login);
    if (command === "enable") {
      database.prepare("UPDATE admin_users SET is_active = 1 WHERE id = ?").run(user.id);
      return;
    }
    const others = database.prepare("SELECT count(*) AS n FROM admin_users WHERE role = 'owner' AND is_active = 1 AND id <> ?").get(user.id);
    if (isLastEnabledOwner({ role: user.role, isActive: user.is_active }, others.n)) throw new Refused(`"${login}" is the last enabled owner and cannot be disabled.`);
    // The version goes up so that enabling again does not bring the old sessions back.
    database.prepare("UPDATE admin_users SET is_active = 0, session_version = session_version + 1 WHERE id = ?").run(user.id);
  });
  log(command === "enable" ? `Enabled "${login}".` : `Disabled "${login}"; the user is signed out everywhere.`);
}

export async function runAdminUser(args, { root = projectRoot, env = process.env, home = homedir(), log = console.log } = {}) {
  const request = parseArguments(args);
  try {
    checkHostingEnv({ root, env, home });
  } catch (error) {
    throw new Refused(error.message);
  }
  const file = databaseFile(root, env);
  log(`Site: ${path.basename(realpathSync(root))}`);
  log(`Database: ${file}`);

  const database = openDatabase(file, request.command === "list");
  try {
    if (request.command === "list") listUsers(database, log);
    else if (request.command === "create") await createUser(database, request, log);
    else if (request.command === "reset") await resetPassword(database, request, env, log);
    else setActive(database, request, log);
  } finally {
    database.close();
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  // As the other database commands do: values from .env apply unless the environment already has them.
  await import("dotenv/config");
  try {
    await runAdminUser(process.argv.slice(2));
  } catch (error) {
    console.error(error instanceof Refused ? `Refused: ${error.message}` : error);
    process.exitCode = 1;
  }
}
