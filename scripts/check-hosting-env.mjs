// Safety check before anything on the cPanel host touches the database: `npm run build:hosting` and
// `npm run db:migrate` (scripts/db-migrate.mjs). See docs/hosting.md. FK Olaine has its own version.
//
// On the host, `node` and `npm` are CloudLinux wrappers: each run loads the environment variables of the application
// whose environment was activated (`source ~/nodevenv/repositories/<app>/24/bin/activate`), including
// TURSO_DATABASE_URL, and names that application in CL_APP_ROOT. The shell itself never sees those variables. Two
// mistakes would therefore go unnoticed:
// - another site's environment is active (the prompt still shows it after `cd`): a migration would change that
//   site's database;
// - no environment is active: the database defaults to an empty ./local.db and a migration "succeeds" on it.
// Both stop here. A third mistake is a database setting that names another site's database (a test site migrating
// prod's database, or handing out a sign-in that works on prod): on the host the database must be a plain file:/ path
// that, with links resolved, lies in the data folder of this site's role (scripts/db-ops.mjs rolePaths); libsql://,
// https:// and relative paths are refused there. The check guards these commands only, not the running site.
// Off the host (no ~/nodevenv) the check only reports the database. Before a database change
// (checkBeforeDatabaseChange, or --require-backup on the command line) it also stops on the host when the site's
// newest manual copy set (scripts/db-ops.mjs; a nightly or monthly one does not count) is older than two hours,
// belongs to another site or was altered, and when the last snapshot installation did not finish.

import { existsSync, readFileSync, realpathSync } from "node:fs";
import { homedir } from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

import { installStateProblem, isInside, parseDatabaseUrl, roleOfAppRoot, rolePaths } from "./db-ops.mjs";
import { BACKUP_MAX_AGE_MINUTES, backupCommand, backupProblem, readLastBackup } from "./deploy-status.mjs";

const projectRoot = fileURLToPath(new URL("../", import.meta.url));

function realOrSelf(target) {
  try { return realpathSync(target); } catch { return path.resolve(target); }
}

/** A file with every link on its way resolved; one not created yet is resolved through its folder. */
function realFile(file) {
  return existsSync(file) ? realpathSync(file) : path.join(realOrSelf(path.dirname(file)), path.basename(file));
}

/** Throws unless `database` (TURSO_DATABASE_URL) is a file in the data folder of the site in `root`. */
function checkOwnDatabase(root, database, home, site) {
  const role = roleOfAppRoot(root, home);
  if (role === "local") {
    throw new Error(`${site} is neither the prod nor the test site of this account, so its database cannot be checked. `
      + "Run this in ~/repositories/afa_olaine or ~/repositories/afa_olaine_test.");
  }
  const realHome = realOrSelf(home);
  const dataFolder = path.dirname(rolePaths(role, { home: realHome, cwd: realHome }).database);
  const parsed = database ? parseDatabaseUrl(database) : { problem: "TURSO_DATABASE_URL is not set." };
  const fix = `Set it in Setup Node.js App to file:${path.join(dataFolder, "app.db")} before building or migrating.`;
  if (parsed.problem) throw new Error(`${parsed.problem} ${fix}`);
  if (!parsed.absolute) throw new Error(`TURSO_DATABASE_URL "${database}" is not an absolute file: path. ${fix}`);
  const real = realFile(parsed.path);
  if (!isInside(real, realOrSelf(dataFolder))) {
    throw new Error(`TURSO_DATABASE_URL points to ${real}, outside the ${role} site's data folder ${dataFolder}. ${fix}`);
  }
}

/** TURSO_DATABASE_URL from the environment, else from a local env file (as Next.js and dotenv would read it). */
function databaseUrl(root, env) {
  if (env.TURSO_DATABASE_URL) return env.TURSO_DATABASE_URL;
  for (const name of [".env.production.local", ".env.local", ".env.production", ".env"]) {
    const file = path.join(root, name);
    if (!existsSync(file)) continue;
    const match = /^TURSO_DATABASE_URL=(.+)$/m.exec(readFileSync(file, "utf8"));
    if (match) return match[1].trim();
  }
  return null;
}

/** Throws with what to do when the host environment does not belong to this site; returns what it found. */
export function checkHostingEnv({ root = projectRoot, env = process.env, home = homedir() } = {}) {
  const onHost = existsSync(path.join(home, "nodevenv"));
  const database = databaseUrl(root, env);
  if (!onHost) return { onHost, database: database ?? "file:./local.db (development default)" };

  const site = path.basename(realOrSelf(root));
  if (!env.CL_APP_ROOT) {
    throw new Error(`No hosting environment is active. Run: source ~/nodevenv/repositories/${site}/24/bin/activate`);
  }
  const appRoot = path.isAbsolute(env.CL_APP_ROOT) ? env.CL_APP_ROOT : path.join(home, env.CL_APP_ROOT);
  if (realOrSelf(appRoot) !== realOrSelf(root)) {
    throw new Error(`The active environment belongs to ${path.basename(appRoot)}, but this is ${site}. `
      + `Open a new terminal and run: source ~/nodevenv/repositories/${site}/24/bin/activate`);
  }
  checkOwnDatabase(root, database, home, site);
  return { onHost, database };
}

/**
 * The check before a step that changes the database (`npm run db:migrate`, scripts/db-migrate.mjs): the environment as
 * above and, on the host with `requireBackup`, a fresh copy set of this site and a finished snapshot installation.
 * Throws with what to do; returns what checkHostingEnv found.
 */
export function checkBeforeDatabaseChange({ root = projectRoot, env = process.env, home = homedir(), requireBackup = true } = {}) {
  const found = checkHostingEnv({ root, env, home });
  if (found.onHost && requireBackup) {
    const missingBackup = backupProblem(readLastBackup(root, { env, home }));
    if (missingBackup) {
      throw new Error(`${missingBackup} Run ${backupCommand(root, home)} first (it must be less than ${BACKUP_MAX_AGE_MINUTES} minutes old).`);
    }
    const unfinished = installStateProblem({ role: roleOfAppRoot(root, home), home, cwd: root });
    if (unfinished) throw new Error(unfinished);
  }
  return found;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    // --require-backup: the step after this one changes the live database, so it needs a fresh copy.
    const { database } = checkBeforeDatabaseChange({ requireBackup: process.argv.includes("--require-backup") });
    console.log(`Hosting check passed. Database: ${database}`);
  } catch (error) {
    console.error(`Stopped: ${error.message}`);
    process.exitCode = 1;
  }
}
