// Puts a fresh copy of production's database and photos on the TEST site, in one command, without stopping the
// application in Setup Node.js App:
//
//   node scripts/refresh-test-from-prod.mjs [--yes] [--dry-run]
//
// Run it in the test site's activated terminal (`source ~/nodevenv/repositories/afa_olaine_test/24/bin/activate &&
// cd ~/repositories/afa_olaine_test`). It takes a `t0` snapshot of production (production keeps running), names the
// test site's one live Passenger process to `db-ops.mjs install --lingering-pid`, installs the snapshot, checks the
// installation, ends that process (Passenger starts a new one that reads the installed database) and asks the site
// for its page. Then the test site is updated with `deploy-update.mjs --role test [--branch <name>]` as usual.
//
// Why this is allowed here and not on production: docs/hosting.md asks for a stopped application before a database
// file is replaced, so that a live process cannot write into the old file meanwhile. The test site has one user, who
// does not use it during the refresh, and its data can be made again by running this script. `install` itself still
// refuses when a load is running in the test database. Production is never touched except by the read-only snapshot,
// and only a process whose folder is exactly this test site's is ever ended.
//
// Everything is also written to one report, ~/deploy-logs/<site>-refresh-<UTC time>.log, with secrets masked.

import { existsSync, realpathSync } from "node:fs";
import { homedir } from "node:os";
import path from "node:path";
import { createInterface } from "node:readline/promises";
import { fileURLToPath, pathToFileURL } from "node:url";

import { checkHostingEnv } from "./check-hosting-env.mjs";
import { Report, REPORT_FOLDER, Stopped, redactor, runLive, stamp } from "./deploy-update.mjs";
import { isRunningApp, listProcessEntries, roleOfAppRoot } from "./db-ops.mjs";

const projectRoot = fileURLToPath(new URL("../", import.meta.url));

const PROD_APP = "afa_olaine";
const NODE_MAJOR = "24";
/** How long Passenger gets to start a new process after the old one was ended. */
export const RESPAWN_WINDOW_MS = 60_000;
export const POLL_MS = 2_000;
/** How long the test site gets to answer with its own page (Passenger needs a few seconds to start). */
export const HTTP_WINDOW_MS = 90_000;
const SHA256 = /^[0-9a-f]{64}$/;
const OUTPUT_TAIL_LINES = 12;

export function parseArgs(argv) {
  const options = { yes: false, dryRun: false, log: null };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--yes") options.yes = true;
    else if (arg === "--dry-run") options.dryRun = true;
    else if (arg === "--log") {
      const value = argv[i + 1];
      if (!value || value.startsWith("--")) throw new Error("--log needs a value.");
      options.log = value;
      i += 1;
    } else throw new Error(`Unknown argument ${arg}. Use: [--yes] [--dry-run].`);
  }
  return options;
}

/** The environment for a command that must run as PRODUCTION from the test site's terminal: nothing of the test
 *  site's activated environment may leak into it, or the production guard of db-ops would see the wrong site. */
export function productionEnv(env, home, testApp) {
  const clean = {};
  for (const [name, value] of Object.entries(env)) {
    if (name.startsWith("CL_") || name.startsWith("npm_") || name === "VIRTUAL_ENV") continue;
    clean[name] = value;
  }
  const testEnvFolder = path.join(home, "nodevenv", "repositories", testApp);
  if (clean.PATH) {
    clean.PATH = clean.PATH.split(path.delimiter).filter((entry) => !(entry === testEnvFolder || entry.startsWith(`${testEnvFolder}${path.sep}`))).join(path.delimiter);
  }
  return clean;
}

/** The test site's own live processes, by their exact application folder (never production's). */
export function testProcesses(entries, testRoot) {
  return entries.filter((entry) => isRunningApp(entry.args, testRoot));
}

/** The snapshot db-ops printed: only a finished, intact production `t0` of schema 1 is accepted. */
export function readSnapshot(output) {
  const start = output.indexOf("{");
  const end = output.lastIndexOf("}");
  if (start < 0 || end < start) throw new Stopped("The snapshot command printed no result (no JSON). Nothing was installed.");
  let result;
  try {
    result = JSON.parse(output.slice(start, end + 1));
  } catch {
    throw new Stopped("The snapshot command's result could not be read. Nothing was installed.");
  }
  const database = result.copy?.database;
  const folder = result.targets?.[0];
  if (result.operation !== "t0" || result.role !== "prod") throw new Stopped("The snapshot is not a production t0. Nothing was installed.");
  if (database?.integrity !== "ok") throw new Stopped(`The snapshot's database did not pass the integrity check (${database?.integrity ?? "no answer"}). Nothing was installed.`);
  if (database.userVersion !== 1) throw new Stopped(`The snapshot is of schema ${database.userVersion}, not 1. Nothing was installed.`);
  if (!SHA256.test(database.sha256 ?? "")) throw new Stopped("The snapshot has no database hash. Nothing was installed.");
  if (!folder || !path.isAbsolute(folder) || path.basename(folder) !== result.set) throw new Stopped("The snapshot names no set folder. Nothing was installed.");
  return { set: result.set, folder, sha256: database.sha256, photos: result.copy?.uploads?.files ?? null };
}

/** What a page answer means for a site that is up: its own page (not Apache's "Index of /" for a stopped app). */
export function isSiteUp({ status, title, closedPage }) {
  if (title && /^Index of/i.test(title)) return false;
  return status === 200 || status === 401 || (status === 503 && closedPage === true);
}

async function defaultFetchPage(url) {
  try {
    const response = await fetch(url, { signal: AbortSignal.timeout(10_000) });
    const body = await response.text();
    const title = /<title>([^<]*)<\/title>/i.exec(body)?.[1] ?? null;
    return { status: response.status, title, closedPage: response.status === 503 ? /Apkope/.test(body) : undefined };
  } catch (error) {
    return { status: 0, error: error.cause?.code ?? error.message };
  }
}

async function defaultAsk(question) {
  const lineReader = createInterface({ input: process.stdin, output: process.stdout });
  try {
    return await lineReader.question(question);
  } finally {
    lineReader.close();
  }
}

const tail = (text) => text.trim().split("\n").slice(-OUTPUT_TAIL_LINES).join("\n");

/**
 * The whole refresh. Returns the exit code: 0 done (or a dry run complete), 1 failed or refused, 2 stopped by the
 * person. All outside things are parameters, so the tests run it without a host.
 */
export async function refreshTest({
  options,
  root = projectRoot,
  env = process.env,
  home = homedir(),
  now = () => new Date(),
  interactive = Boolean(process.stdin.isTTY),
  ask = defaultAsk,
  run = runLive,
  checkEnv = (siteRoot) => checkHostingEnv({ root: siteRoot, env, home }),
  listEntries = listProcessEntries,
  kill = (pid, signal) => process.kill(pid, signal),
  fetchPage = defaultFetchPage,
  sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
  execPath = process.execPath,
  respawnWindowMs = RESPAWN_WINDOW_MS,
  httpWindowMs = HTTP_WINDOW_MS,
  print = (text) => console.log(text),
  onReport = () => {},
}) {
  const siteName = path.basename(root);
  const redact = redactor(env);
  const reportFile = options.log ?? path.join(home, REPORT_FOLDER, `${siteName}-refresh-${stamp(now())}.log`);
  const report = new Report({ file: reportFile, redact, now, print });
  onReport(report);
  const say = (text) => report.say(text);
  const prodRoot = path.join(home, "repositories", PROD_APP);
  const prodActivate = path.join(home, "nodevenv", "repositories", PROD_APP, NODE_MAJOR, "bin", "activate");
  let changed = false;

  say(`Report: ${reportFile}`);
  try {
    if (!interactive && !options.yes && !options.dryRun) throw new Stopped("There is no terminal to answer in. Run it in a terminal, or add --yes.");

    report.heading("Checks before any change (nothing is written)");
    checkEnv(root);
    if (roleOfAppRoot(root, home) !== "test") throw new Stopped(`${root} is not the test site's folder. This script runs only there; production is never refreshed from a copy.`);
    say("ok: folder belongs to the test site, its environment is the active one");
    if (!existsSync(prodRoot) || !existsSync(prodActivate)) throw new Stopped(`Production's folder or Node environment is not where the snapshot needs them (${prodRoot}, ${prodActivate}).`);
    say("ok: production's folder and Node environment are there");
    const live = testProcesses(listEntries(), existsSync(root) ? realpathSync(root) : root);
    if (live.length > 1) {
      throw new Stopped(`Passenger runs ${live.length} processes of the test site (${live.map((entry) => entry.pid).join(", ")}). Stop the app in Setup Node.js App and follow "Restoring a copy" in docs/hosting.md instead.`);
    }
    const oldPid = live[0]?.pid ?? null;
    say(oldPid === null ? "ok: no live process of the test site (Passenger starts it on the first request)" : `ok: one live process of the test site, number ${oldPid}`);

    report.heading("Plan");
    say("1. Snapshot of production (db-ops t0, production keeps running, nothing in it changes)");
    say(`2. Install it on the test site: its database and photos are REPLACED${oldPid === null ? "" : `, the live process ${oldPid} is named to the install`}`);
    say("3. Check the installation");
    say(`4. ${oldPid === null ? "Nothing to end" : `End process ${oldPid}; Passenger starts a new one that reads the installed database`}`);
    say("5. Ask the test site for its page");
    if (options.dryRun) {
      say("Dry run: nothing was changed.");
      return 0;
    }
    if (!options.yes) {
      say("Everything entered on the test site is lost: it becomes a copy of production as of now.");
      for (;;) {
        const answer = (await ask("Go on? y = yes, q = stop: ")).trim().toLowerCase();
        if (answer === "y") break;
        if (answer === "q" || answer === "n") throw new Stopped("Stopped by the person. Nothing was changed.", 2);
      }
    }

    report.heading("Snapshot of production");
    const snapshotRun = await run("bash", ["-c", 'source "$1" && cd "$2" && node scripts/db-ops.mjs t0 --role prod', "bash", prodActivate, prodRoot], { cwd: prodRoot, env: productionEnv(env, home, siteName), quiet: true });
    report.write(snapshotRun.output);
    if (snapshotRun.code !== 0) throw new Stopped(`The snapshot of production failed (exit ${snapshotRun.code}). Nothing was installed. Last lines:\n${tail(snapshotRun.output)}`);
    const snapshot = readSnapshot(snapshotRun.output);
    say(`Snapshot ${snapshot.set}: database hash ${snapshot.sha256.slice(0, 12)}…, ${snapshot.photos ?? "?"} photos`);

    report.heading("Install on the test site");
    changed = true;
    const installArgs = [path.join(root, "scripts", "db-ops.mjs"), "install", snapshot.folder, "--role", "test", "--expect", snapshot.sha256, "--app-stopped"];
    if (oldPid !== null) installArgs.push("--lingering-pid", String(oldPid));
    const installRun = await run(execPath, installArgs, { cwd: root, env, quiet: true });
    report.write(installRun.output);
    if (installRun.code !== 0) throw new Stopped(`The install failed (exit ${installRun.code}). Last lines:\n${tail(installRun.output)}\nThe test site may be half installed: run \`node scripts/db-ops.mjs check-install --role test\`, then run this script again.`);
    say("Installed.");

    report.heading("Check the installation");
    const checkRun = await run(execPath, [path.join(root, "scripts", "db-ops.mjs"), "check-install", "--role", "test"], { cwd: root, env, quiet: true });
    report.write(checkRun.output);
    if (checkRun.code !== 0 || !/installation is complete/i.test(checkRun.output)) throw new Stopped(`The installation is not complete: ${tail(checkRun.output)}`);
    say("The installation is complete and matches its set.");

    report.heading("Restart the test site's process");
    if (oldPid === null) {
      say("There was no live process; Passenger starts the site on the first request.");
    } else {
      try {
        kill(oldPid, "SIGTERM");
        say(`Ended process ${oldPid}.`);
      } catch (error) {
        if (error.code !== "ESRCH") throw new Stopped(`Process ${oldPid} could not be ended: ${error.message}`);
        say(`Process ${oldPid} was already gone.`);
      }
      const until = Date.now() + respawnWindowMs;
      let fresh = null;
      for (;;) {
        fresh = testProcesses(listEntries(), existsSync(root) ? realpathSync(root) : root).find((entry) => entry.pid !== oldPid) ?? null;
        if (fresh || Date.now() > until) break;
        await sleep(POLL_MS);
      }
      say(fresh ? `Passenger started a new process, number ${fresh.pid}.` : "No new process yet: Passenger starts the site on the first request.");
    }

    report.heading("The test site's page");
    const base = env.SITE_URL?.replace(/\/+$/, "");
    if (!base) {
      say("SITE_URL is not set: the page was not asked for. Open the test site yourself.");
    } else {
      const until = Date.now() + httpWindowMs;
      for (;;) {
        const answer = await fetchPage(`${base}/`);
        report.write(`  ${base}/: ${answer.status}${answer.title ? ` "${answer.title}"` : ""}${answer.error ? ` (${answer.error})` : ""}`);
        if (isSiteUp(answer)) {
          say(`${base}/: ${answer.status}${answer.title ? ` "${answer.title}"` : ""}`);
          break;
        }
        if (Date.now() > until) {
          throw new Stopped(`${base}/ did not answer as a running site for ${Math.round(httpWindowMs / 1000)} seconds (last: ${answer.status}${answer.title ? ` "${answer.title}"` : ""}${answer.error ? `, ${answer.error}` : ""}). The copy IS installed. If the page is "Index of /", the app is stopped in Setup Node.js App: press Start App.`);
        }
        await sleep(POLL_MS);
      }
    }

    say(`\nDONE. The test site now holds production's copy ${snapshot.set}. Next: update the test site as usual (deploy-update.mjs --role test [--branch <name>]).`);
    return 0;
  } catch (error) {
    if (error instanceof Stopped) {
      say(`\nSTOPPED. ${error.message}`);
      if (!changed) say("Nothing on the test site was changed.");
      return error.exitCode;
    }
    say(`\nFAILED. ${error.message}`);
    return 1;
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  try {
    process.exitCode = await refreshTest({ options: parseArgs(process.argv.slice(2)) });
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
