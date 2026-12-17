// One command that updates a site on the cPanel host the way docs/hosting.md describes: checks first (nothing is
// written), then, one step after the other and each checked: a database copy, `git pull`, `npm install` when the
// packages changed, `npm run db:migrate`, `npm run build:hosting`, and checks of the new build.
//
//   node scripts/deploy-update.mjs --role test|prod [--branch <name>, test only] [--yes] [--dry-run]
//
// Before every step that writes, it says what it will run and waits for `y` (`q` stops, `s` skips a step that is
// safe to skip). `--yes` asks nothing but still stops at the first failure. `--dry-run` runs only the checks and
// prints the plan. It never rolls anything back and never touches the other site.
//
// Everything is also written to one report, ~/deploy-logs/<site>-<role>-<UTC time>.log: the commands with their
// complete output, the answers, times, versions and the result. Secrets are masked before anything is printed or
// written (see redactor), so the report can be handed over as it is. After `git pull` the script starts itself again
// (`--after-pull`), so the rest of the steps run the pulled code, not the old one in memory.

import { spawn, spawnSync } from "node:child_process";
import { appendFileSync, existsSync, mkdirSync, readFileSync, rmSync, statSync, unlinkSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import path from "node:path";
import { createInterface } from "node:readline/promises";
import { fileURLToPath, pathToFileURL } from "node:url";

import { otherBuilds } from "./build-hosting.mjs";
import { checkHostingEnv } from "./check-hosting-env.mjs";
import { readLatestSet, roleOfAppRoot } from "./db-ops.mjs";
import { packageMismatches } from "./deploy-status.mjs";

const projectRoot = fileURLToPath(new URL("../", import.meta.url));

export const REPORT_FOLDER = "deploy-logs";
export const ROLES = ["test", "prod"];
/** The work stops below this much free space on the volume that holds the account. */
export const MIN_FREE_MB = 500;
/** A freshly restarted site answers 404 for about half a minute (docs/hosting.md), so the pages are asked for a while. */
export const HTTP_WINDOW_MS = 90_000;
export const HTTP_RETRY_MS = 5_000;
export const HTTP_PATHS = ["/", "/sitemap.xml", "/feed.xml"];
/** Answers that are fine for a site: the test site may be closed to guests (503) or behind a login (401). */
export const OK_STATUSES = { prod: [200], test: [200, 401, 503] };
/** A BUILD_ID older than this was not made by the build that just ran. */
export const BUILD_ID_MAX_AGE_MS = 30 * 60_000;
/** Settings whose presence (never value) goes into the report. */
export const KNOWN_SETTINGS = ["CRON_SECRET", "NODE_AUTH_TOKEN", "SESSION_SECRET", "SITE_URL", "SMTP_HOST", "TURSO_DATABASE_URL", "UPLOADS_DIR", "NODE_ENV", "SITE_ADMIN_ONLY", "BUILD_HEAP_MB"];
const SECRET_NAME = /SECRET|TOKEN|PASSWORD|PASS$|KEY|AUTH/i;
const MIN_SECRET_LENGTH = 4;
const REGISTRY_PACKAGE = /^npm:(@[^@/]+\/[^@/]+)@(\d+\.\d+\.\d+\S*)$/;
const MASK = "[hidden]";
const STATE_SUFFIX = ".state.json";

/** Hides what must not be printed or written: the values of settings that look like secrets, `Bearer` and `Basic`
 *  headers, GitHub and npm tokens, and the user and password in a web address. */
export function redactor(env = process.env) {
  const values = Object.entries(env)
    .filter(([name, value]) => SECRET_NAME.test(name) && typeof value === "string" && value.length >= MIN_SECRET_LENGTH)
    .map(([, value]) => value)
    .sort((a, b) => b.length - a.length);
  return (text) => {
    let out = String(text);
    for (const value of values) out = out.split(value).join(MASK);
    return out
      .replace(/\b(Bearer|Basic)\s+[A-Za-z0-9._~+/=-]{8,}/gi, `$1 ${MASK}`)
      .replace(/\b(?:gh[pousr]_|github_pat_|npm_)[A-Za-z0-9_]{16,}/g, MASK)
      .replace(/(\w+:\/\/)[^\s/@:]+:[^\s/@]+@/g, `$1${MASK}@`);
  };
}

const DEFAULT_BRANCH = "main";
const BRANCH_NAME = /^[A-Za-z0-9][A-Za-z0-9._/-]*$/;

export function parseArgs(argv) {
  const options = { role: null, branch: DEFAULT_BRANCH, yes: false, dryRun: false, afterPull: false, from: null, log: null };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--yes") options.yes = true;
    else if (arg === "--dry-run") options.dryRun = true;
    else if (arg === "--after-pull") options.afterPull = true;
    else if (["--role", "--branch", "--from", "--log"].includes(arg)) {
      const value = argv[i + 1];
      if (!value || value.startsWith("--")) throw new Error(`${arg} needs a value.`);
      options[{ "--role": "role", "--branch": "branch", "--from": "from", "--log": "log" }[arg]] = value;
      i += 1;
    } else throw new Error(`Unknown argument ${arg}. Use: --role test|prod [--branch <name>] [--yes] [--dry-run].`);
  }
  if (!ROLES.includes(options.role)) throw new Error("Give the site: --role test or --role prod.");
  if (!BRANCH_NAME.test(options.branch)) throw new Error(`"${options.branch}" is not a usable branch name.`);
  // Production is only ever built from main: a work branch may be tried on the test site alone.
  if (options.role === "prod" && options.branch !== DEFAULT_BRANCH) throw new Error(`--branch ${options.branch} is for the test site only; production is always updated from ${DEFAULT_BRANCH}.`);
  return options;
}

const pad = (n) => String(n).padStart(2, "0");
export function stamp(now) {
  return `${now.getUTCFullYear()}${pad(now.getUTCMonth() + 1)}${pad(now.getUTCDate())}-${pad(now.getUTCHours())}${pad(now.getUTCMinutes())}${pad(now.getUTCSeconds())}`;
}
const riga = (now) => new Intl.DateTimeFormat("sv-SE", { timeZone: "Europe/Riga", dateStyle: "short", timeStyle: "medium" }).format(now);

/** The one report file. Every line is masked before it is written or printed. */
export class Report {
  constructor({ file, redact, now = () => new Date(), print = (text) => console.log(text) }) {
    this.file = file;
    this.redact = redact;
    this.now = now;
    this.print = print;
    this.lastHeading = "start";
    mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
  }

  /** A line for the report and the screen. */
  say(text) {
    const clean = this.redact(text);
    appendFileSync(this.file, `${clean}\n`, { mode: 0o600 });
    this.print(clean);
  }

  /** Text for the report only (the screen already showed it live). */
  write(text) {
    appendFileSync(this.file, `${this.redact(text)}\n`, { mode: 0o600 });
  }

  heading(title) {
    this.lastHeading = title;
    this.write(`\n=== ${title} | ${this.now().toISOString()} UTC | ${riga(this.now())} Riga ===`);
    this.print(`\n== ${this.redact(title)}`);
  }
}

/** The run stopped on purpose (`code` 2) or because something failed (`code` 1). */
export class Stopped extends Error {
  constructor(message, code = 1) {
    super(message);
    this.exitCode = code;
  }
}

/** Runs a command, shows its output as it comes and returns it whole. `quiet` keeps the output off the screen and out of the report. */
export function runLive(command, args, { cwd = projectRoot, env = process.env, quiet = false, onLine = () => {} } = {}) {
  return new Promise((resolve) => {
    const child = spawn(command, args, { cwd, env, stdio: ["ignore", "pipe", "pipe"] });
    let output = "";
    const take = (chunk) => {
      const text = chunk.toString();
      output += text;
      if (!quiet) onLine(text);
    };
    child.stdout.on("data", take);
    child.stderr.on("data", take);
    child.on("error", (error) => resolve({ code: 127, output: `${output}${error.message}\n` }));
    child.on("close", (code) => resolve({ code: code ?? 1, output }));
  });
}

function readJson(file) {
  return JSON.parse(readFileSync(file, "utf8"));
}

/** `{ name, version }` of the database package a package.json pins, or null. */
export function pinnedPackage(manifestText) {
  const spec = JSON.parse(manifestText).dependencies?.["@olaine/database"];
  const match = REGISTRY_PACKAGE.exec(String(spec ?? ""));
  return match ? { name: match[1], version: match[2] } : null;
}

/** Counts of free megabytes from `df -Pk` output, or null. */
export function freeMegabytes(dfOutput) {
  const row = dfOutput.trim().split("\n").at(-1)?.trim().split(/\s+/);
  const kilobytes = Number(row?.[3]);
  return Number.isFinite(kilobytes) ? Math.floor(kilobytes / 1024) : null;
}

/** Passes whole lines on, so a secret cut in two by the chunks of a live output is still masked. */
export function lineBuffer(emit) {
  let pending = "";
  return {
    push(chunk) {
      pending += chunk;
      const end = pending.lastIndexOf("\n");
      if (end < 0) return;
      emit(pending.slice(0, end));
      pending = pending.slice(end + 1);
    },
    flush() {
      if (pending) emit(pending);
      pending = "";
    },
  };
}

/** One page: its status, whether a 503 is the site's own closed page ("Apkope"), or why it could not be reached. */
async function defaultFetchPage(url) {
  try {
    const response = await fetch(url, { signal: AbortSignal.timeout(10_000) });
    return { status: response.status, closedPage: response.status === 503 ? /Apkope/.test(await response.text()) : undefined };
  } catch (error) {
    return { status: 0, error: error.cause?.code ?? error.message };
  }
}

/**
 * The whole update. Returns the process exit code: 0 done (or dry run complete), 1 failed or refused, 2 stopped by the
 * person. All outside things are parameters, so the tests run it without a host.
 */
export async function deployUpdate({
  options,
  root = projectRoot,
  env = process.env,
  home = homedir(),
  now = () => new Date(),
  interactive = Boolean(process.stdin.isTTY),
  ask = defaultAsk,
  run = runLive,
  checkEnv = (siteRoot) => checkHostingEnv({ root: siteRoot, env, home }),
  findBuilds = otherBuilds,
  readSet = (role) => readLatestSet({ role, env, home, cwd: root }),
  findMismatches = packageMismatches,
  fetchStatus = defaultFetchPage,
  sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
  execPath = process.execPath,
  nodeVersion = process.version,
  httpWindowMs = HTTP_WINDOW_MS,
  argv1 = fileURLToPath(import.meta.url),
  restartSelf = (args) => spawnSync(execPath, args, { cwd: root, stdio: "inherit", env }).status ?? 1,
  // The exit code is written to a temporary file and moved, so the file never exists half written.
  startBuild = ({ outFile, codeFile }) => {
    const script = 'BUILD_HEAP_MB=1536 npm run build:hosting > "$1" 2>&1; echo $? > "$2.tmp"; mv "$2.tmp" "$2"';
    const child = spawn("sh", ["-c", script, "sh", outFile, codeFile], { cwd: root, env, detached: true, stdio: "ignore" });
    child.unref();
  },
  buildTimeoutMs = 45 * 60_000,
  buildPollMs = 3_000,
  print = (text) => console.log(text),
  onReport = () => {},
}) {
  const { role, branch } = options;
  const redact = redactor(env);
  const reportFile = options.log ?? path.join(home, REPORT_FOLDER, `${path.basename(root)}-${role}-${stamp(now())}.log`);
  const report = new Report({ file: reportFile, redact, now, print });
  onReport(report);
  const say = (text) => report.say(text);
  const node = (script, ...args) => [execPath, [path.join(root, "scripts", script), ...args]];
  const git = (...args) => run("git", args, { cwd: root, env, quiet: true });
  const text = (result) => result.output.trim();
  let changed = false;
  let startHead = null;
  let releaseLock = () => {};
  /** Asks until the answer is one of `allowed` (n counts as q). An empty answer is never taken for a yes: an Enter
   *  pressed while a long step ran is still waiting in the terminal and would otherwise answer the next question. */
  async function choose(question, allowed) {
    for (;;) {
      let answer = (await ask(question)).trim().toLowerCase();
      if (answer === "n") answer = "q";
      if (allowed.includes(answer)) return answer;
    }
  }

  say(`Report: ${reportFile}`);
  try {
    if (!interactive && !options.yes && !options.dryRun) {
      throw new Stopped("There is no terminal to answer in. Run it in a terminal, or add --yes.");
    }
    // The run that starts again after the pull is a child of the one that holds the lock.
    if (!options.afterPull && !options.dryRun) releaseLock = takeLock();
    if (!options.afterPull) {
      report.heading("Start");
      report.write(`script: ${path.relative(root, argv1) || "deploy-update.mjs"}, role: ${role}, branch: ${branch}, yes: ${options.yes}, dry-run: ${options.dryRun}`);
      report.write(`app folder name: ${path.basename(root)}`);
      report.write(`node ${nodeVersion}, platform ${process.platform}`);
      report.write(`started: ${now().toISOString()} UTC, ${riga(now())} Riga`);
      report.write(`settings present: ${KNOWN_SETTINGS.map((name) => `${name}=${env[name] ? "set" : "missing"}`).join(", ")}`);
    } else {
      report.heading("Continued after git pull (new code)");
    }

    const facts = await preflight();
    if (options.dryRun) {
      printPlan(facts);
      say("Dry run: nothing was changed.");
      return 0;
    }
    if (!options.afterPull) {
      printPlan(facts);
      await confirmStart();
    }

    const before = facts.before;
    if (!options.afterPull) {
      await step({
        name: "Database copy",
        why: `Makes a copy of the ${role} database and photos. The build refuses to start without a fresh one, and it is what a rollback restores.`,
        command: node("db-ops.mjs", "backup", "--role", role),
        skippable: true,
      });
      const set = readSet(role);
      report.write(`newest copy by hand: ${set?.ts ?? "none"}${set?.problem ? ` (problem: ${set.problem})` : ""}`);
      if (set?.restoreDatabase) report.write(`restore command: ${set.restoreDatabase}`);

      if (facts.behind > 0) {
        if (facts.lockModified) {
          await step({
            name: "Reset package-lock.json",
            why: "The host's npm rewrites package-lock.json on every install (docs/hosting.md). It is put back to the committed one so the pull is not blocked; the host's npm ignores the lock file anyway.",
            command: ["git", ["checkout", "--", "package-lock.json"]],
          });
        }
        await step({
          name: "git pull",
          why: `Brings ${facts.behind} new commit(s) from origin/${branch} (fast-forward only).`,
          command: ["git", ["pull", "--ff-only", "origin", branch]],
        });
        report.heading("Starting again with the pulled code");
        const code = restartSelf([
          argv1, "--role", role, "--branch", branch, "--after-pull", "--from", facts.head, "--log", reportFile,
          ...(options.yes ? ["--yes"] : []),
        ]);
        return code;
      }
    }

    const installNeeded = await needsInstall();
    if (installNeeded) {
      await step({
        name: "npm install",
        why: `Installs the packages (${installNeeded}). Not npm ci: it removes node_modules first.`,
        command: ["npm", ["install"]],
      });
      const left = findMismatches(root);
      if (left.length > 0) throw new Stopped(`After npm install the packages still do not match package.json: ${left.join("; ")}`);
      report.write("packages match package.json");
    } else {
      report.write("npm install skipped: the packages match package.json and package.json and the lock file did not change");
    }

    await step({
      name: "Database check and migration",
      why: "npm run db:migrate: checks the database; a new database package may add tables, otherwise nothing is changed.",
      command: ["npm", ["run", "db:migrate"]],
    });

    await build();
    await checkResult(before);

    const finalId = readBuildId();
    await saveInstallState();
    say(`\nDONE. ${path.basename(root)} (${role}) is updated: BUILD_ID ${finalId?.id ?? "unknown"}.`);
    say(`Report: ${reportFile}`);
    return 0;
  } catch (error) {
    const stopped = error instanceof Stopped;
    report.heading(stopped && error.exitCode === 2 ? "Stopped by the person" : "STOPPED");
    say(error.message);
    if (!stopped) report.write(error.stack ?? String(error));
    if (changed) for (const hint of rollbackHints()) say(hint);
    say(`Send this report as it is if something is unclear: ${reportFile}`);
    return stopped ? error.exitCode : 1;
  } finally {
    releaseLock();
  }

  // --- helpers below share the closure above ---

  function readBuildId() {
    const file = path.join(root, ".next", "BUILD_ID");
    if (!existsSync(file)) return null;
    return { id: readFileSync(file, "utf8").trim(), modified: statSync(file).mtimeMs };
  }

  function rollbackHints() {
    return [
      `The code before this update was ${options.from ?? startHead ?? "unknown"}: docs/hosting.md "Rolling back" says when to go back to it.`,
      "Nothing was rolled back by the script. If a build was installed and must go: npm run build:rollback (the database stays as it is).",
      "The database is restored only when db:migrate changed something the previous build cannot read (added tables are not that): see \"Rolling back\" in docs/hosting.md; the restore command is in the report.",
    ];
  }

  async function preflight() {
    report.heading("Checks before any change (nothing is written)");
    const problems = [];
    const note = (line) => say(`  ok: ${line}`);

    const onHostRole = roleOfAppRoot(root, home);
    if (onHostRole !== role) problems.push(`This folder is the ${onHostRole === "local" ? "local checkout, not a hosted site" : `${onHostRole} site`}, but --role ${role} was given.`);
    else note(`folder belongs to the ${role} site`);

    // Which environment is active is checked below by check-hosting-env (CL_APP_ROOT); `node` there is a wrapper, so
    // process.execPath says nothing about it.
    if (!/^v24\./.test(nodeVersion)) problems.push(`Node is ${nodeVersion}, the sites run Node 24: activate the site's environment first (source ~/nodevenv/.../24/bin/activate).`);
    else note(`node ${nodeVersion}`);
    report.write(`  node binary: ${execPath}, CL_APP_ROOT: ${env.CL_APP_ROOT ?? "not set"}`);

    // Not trimmed: the first status line starts with a space (" M file").
    const status = (await git("status", "--porcelain")).output.replace(/\n+$/, "");
    // tmp/ is Passenger's restart file; the host's npm rewrites package-lock.json on every install.
    const lockModified = status.split("\n").some((line) => /^ M package-lock\.json$/.test(line));
    const dirty = status.split("\n").filter((line) => line && !/^\?\? tmp\/$/.test(line) && !/^ M package-lock\.json$/.test(line));
    if (dirty.length > 0) problems.push(`The folder has local changes: ${dirty.slice(0, 5).join("; ")}`);
    else note(`no local changes (tmp/ and a rewritten package-lock.json are normal on the host${lockModified ? "; the lock file is modified" : ""})`);

    const current = text(await git("branch", "--show-current"));
    if (current !== branch) problems.push(`The folder is on the branch "${current}", not ${branch}.`);
    else note(`branch ${branch}`);

    const builds = findBuilds();
    if (builds.length > 0) problems.push(`Another build is running (${builds.map((b) => `pid ${b.pid}, ${b.elapsed}`).join("; ")}). Wait for it to end, then run this again.`);
    else note("no other build is running");

    const disk = await run("df", ["-Pk", home], { quiet: true });
    const free = disk.code === 0 ? freeMegabytes(disk.output) : null;
    if (free === null) report.write("  disk: could not be read");
    else if (free < MIN_FREE_MB) problems.push(`Only ${free} MB free on the volume (need ${MIN_FREE_MB}).`);
    else note(`${free} MB free on the volume`);

    const fetched = await git("fetch", "origin");
    if (fetched.code !== 0) problems.push(`git fetch failed: ${text(fetched).slice(-300)}`);
    const head = text(await git("rev-parse", "--short", "HEAD"));
    const target = text(await git("rev-parse", "--short", `origin/${branch}`));
    startHead = head;
    const count = async (range) => {
      const result = await git("rev-list", "--count", range);
      if (result.code !== 0 || !/^\d+$/.test(text(result))) {
        problems.push(`git could not count the commits ${range}: ${text(result).slice(-200)}`);
        return 0;
      }
      return Number(text(result));
    };
    const behind = await count(`HEAD..origin/${branch}`);
    const ahead = await count(`origin/${branch}..HEAD`);
    if (ahead > 0) problems.push(`The folder has ${ahead} commit(s) that are not on origin/${branch}.`);
    report.write(`  git: HEAD ${head}, origin/${branch} ${target}, behind ${behind}, ahead ${ahead}`);
    if (behind > 0) report.write(`  commits to come:\n${text(await git("log", "--oneline", `HEAD..origin/${branch}`))}`);

    const targetManifest = behind > 0 ? text(await git("show", `origin/${branch}:package.json`)) : readFileSync(path.join(root, "package.json"), "utf8");
    const pinned = pinnedPackage(targetManifest);
    let installed = null;
    const installedFile = path.join(root, "node_modules", "@olaine", "database", "package.json");
    if (existsSync(installedFile)) installed = readJson(installedFile).version;
    report.write(`  database package: installed ${installed ?? "nothing"}, will be pinned ${pinned?.version ?? "unknown"}`);
    if (!pinned) problems.push("package.json does not pin the database package as npm:@scope/name@x.y.z.");

    if (pinned && installed !== pinned.version) {
      if (!env.NODE_AUTH_TOKEN) problems.push("NODE_AUTH_TOKEN is not set, so the new database package cannot be downloaded.");
      else {
        const view = await run("npm", ["view", `${pinned.name}@${pinned.version}`, "version"], { cwd: root, env, quiet: true });
        if (view.code !== 0 || !view.output.includes(pinned.version)) {
          problems.push(`The registry does not give ${pinned.name}@${pinned.version} (token missing rights or version not published): ${text(view).slice(-300)}`);
        } else note(`registry gives ${pinned.name}@${pinned.version}`);
      }
    } else if (pinned) note("the pinned database package is already installed");

    let environment = null;
    try {
      environment = checkEnv(root);
      note(`environment ok, database ${environment.database}`);
    } catch (error) {
      problems.push(`Environment check: ${error.message}`);
    }

    const cron = await run("crontab", ["-l"], { quiet: true });
    if (cron.code === 0) {
      const lines = cron.output.split("\n");
      const nightly = lines.filter((line) => line.includes(`db-ops.mjs nightly --role ${role}`)).length;
      const sync = lines.filter((line) => line.includes("sync-fixtures")).length;
      report.write(`  cron (counts only): nightly lines for ${role}: ${nightly}, sync lines: ${sync}`);
      if (nightly !== 1) report.write("  WARNING: the nightly copy should have exactly one cron line.");
    } else report.write("  cron: not readable here (skipped)");

    const before = readBuildId();
    report.write(`  current BUILD_ID: ${before?.id ?? "none"}`);

    if (problems.length > 0) throw new Stopped(`Refused, nothing was changed:\n  - ${problems.join("\n  - ")}`);
    return { head, target, behind, pinned, installed, before, lockModified, database: environment?.database };
  }

  function printPlan(facts) {
    report.heading("Plan");
    const lines = [
      `Site: ${role}. Now at ${facts.head}${facts.behind > 0 ? `, ${facts.behind} new commit(s) to pull (to ${facts.target})` : " (up to date)"}.`,
      "1. Database copy (db-ops backup)",
      facts.behind > 0 ? "2. git pull --ff-only, then the script starts again with the new code" : "2. git pull: nothing to pull",
      "3. npm install, only if the packages changed",
      "4. npm run db:migrate",
      "5. npm run build:hosting (about 5 minutes), BUILD_HEAP_MB=1536",
      "6. Checks: new BUILD_ID, pages answer, the copy is intact",
    ];
    for (const line of lines) say(line);
  }

  async function confirmStart() {
    if (options.yes) return;
    const answer = await choose("\ny = start, q = stop: ", ["y", "q"]);
    report.write(`answer at start: ${answer}`);
    if (answer === "q") throw new Stopped("Stopped before any change.", 2);
  }

  /** One writing step: says what it will do, waits, runs, checks the exit code, offers retry/skip/quit on failure. */
  async function step({ name, why, command, skippable = false, env: stepEnv = env }) {
    const [program, args] = command;
    const commandLine = [path.basename(program) === "node" || program === execPath ? "node" : program, ...args.map((a) => (path.isAbsolute(a) ? path.relative(root, a) : a))].join(" ");
    for (;;) {
      report.heading(`Step: ${name}`);
      say(why);
      say(`Command: ${commandLine}`);
      if (!options.yes) {
        const answer = await choose(`y = run${skippable ? ", s = skip" : ""}, q = stop: `, skippable ? ["y", "s", "q"] : ["y", "q"]);
        report.write(`answer: ${answer}`);
        if (answer === "q") throw new Stopped(`Stopped by the person before "${name}".`, 2);
        if (answer === "s") {
          say(`Skipped: ${name}`);
          return "skipped";
        }
      }
      changed = true;
      const startedAt = now();
      const lines = lineBuffer((line) => print(redact(line)));
      const result = await run(program, args, { cwd: root, env: stepEnv, onLine: lines.push });
      lines.flush();
      report.write(`command: ${commandLine}\nexit code: ${result.code}, ${Math.round((now() - startedAt) / 1000)} s\n--- output ---\n${result.output}--- end ---`);
      if (result.code === 0) return "done";

      say(`"${name}" failed with exit code ${result.code}. Last lines:\n${result.output.trim().split("\n").slice(-30).join("\n")}`);
      if (options.yes) throw new Stopped(`"${name}" failed (exit code ${result.code}); stopped because --yes does not retry.`);
      const answer = await choose(`r = retry, ${skippable ? "s = skip, " : ""}q = stop: `, skippable ? ["r", "s", "q"] : ["r", "q"]);
      report.write(`answer after failure: ${answer}`);
      if (answer === "r") continue;
      if (answer === "s") return "skipped";
      throw new Stopped(`"${name}" failed (exit code ${result.code}) and was not retried.`);
    }
  }

  async function needsInstall() {
    const mismatches = findMismatches(root);
    if (mismatches.length > 0) return mismatches.join("; ");
    // The commit the packages were last installed for: given by the run that pulled, else the one the last finished
    // run saved. Without either, only the database package is compared.
    const base = options.from ?? readInstallState();
    if (base) {
      const result = await git("diff", "--name-only", base, "HEAD", "--", "package.json", "package-lock.json");
      if (result.code === 0 && text(result)) return `${text(result).split("\n").join(", ")} changed since ${base}`;
    }
    return null;
  }

  function stateFile() {
    return path.join(home, REPORT_FOLDER, `${path.basename(root)}-${role}${STATE_SUFFIX}`);
  }

  function readInstallState() {
    try {
      return JSON.parse(readFileSync(stateFile(), "utf8")).commit ?? null;
    } catch {
      return null;
    }
  }

  async function saveInstallState() {
    const head = text(await git("rev-parse", "HEAD"));
    if (/^[0-9a-f]{7,40}$/.test(head)) writeFileSync(stateFile(), JSON.stringify({ commit: head, at: now().toISOString() }), { mode: 0o600 });
  }

  /** One update at a time per site: a second terminal is told to wait. A lock left by a dead process is cleared. */
  function takeLock() {
    const dir = path.join(home, REPORT_FOLDER, `.lock-${path.basename(root)}`);
    mkdirSync(path.dirname(dir), { recursive: true, mode: 0o700 });
    for (let attempt = 0; attempt < 2; attempt += 1) {
      try {
        mkdirSync(dir);
        writeFileSync(path.join(dir, "pid"), String(process.pid));
        return () => rmSync(dir, { recursive: true, force: true });
      } catch (error) {
        if (error.code !== "EEXIST") throw error;
        const other = Number(readFileSync(path.join(dir, "pid"), "utf8").trim() || 0);
        let alive = false;
        try { process.kill(other, 0); alive = other > 0; } catch { alive = false; }
        if (alive) throw new Stopped(`Another update of this site is running (process ${other}). Wait for it, then run this again.`);
        rmSync(dir, { recursive: true, force: true });
      }
    }
    throw new Stopped(`Could not take the update lock ${dir}.`);
  }

  /** The build runs detached with its output in a file, so a closed terminal does not cut it; the file is followed here. */
  async function build() {
    const name = "Build";
    report.heading(`Step: ${name}`);
    say("Builds the new version (about 5 minutes) in a separate folder and installs it only when it succeeded; the running site keeps answering.");
    const outFile = path.join(path.dirname(report.file), `${path.basename(report.file, ".log")}-build.out`);
    const codeFile = `${outFile}.code`;
    if (existsSync(codeFile)) unlinkSync(codeFile);
    say("Command: BUILD_HEAP_MB=1536 npm run build:hosting");
    if (!options.yes) {
      const answer = await choose("y = run, q = stop: ", ["y", "q"]);
      report.write(`answer: ${answer}`);
      if (answer === "q") throw new Stopped(`Stopped by the person before "${name}".`, 2);
    }
    changed = true;
    const startedAt = now();
    startBuild({ outFile, codeFile });
    say(`Build output file: ${outFile} (the build keeps running if this terminal closes; run the script again when it has ended).`);
    let shown = 0;
    const lines = lineBuffer((line) => print(redact(line)));
    const follow = () => {
      if (!existsSync(outFile)) return;
      const content = readFileSync(outFile, "utf8");
      if (content.length > shown) lines.push(content.slice(shown));
      shown = content.length;
    };
    const deadline = Date.now() + buildTimeoutMs;
    const exitCode = () => (existsSync(codeFile) && /^\d+$/.test(readFileSync(codeFile, "utf8").trim()) ? Number(readFileSync(codeFile, "utf8").trim()) : null);
    while (exitCode() === null) {
      if (Date.now() > deadline) throw new Stopped(`The build did not end in ${Math.round(buildTimeoutMs / 60_000)} minutes. It may still be running: ps -u "$USER" -o pid,etime,args | grep -E 'build-hosting|next build'. Output so far: ${outFile}`);
      follow();
      await sleep(buildPollMs);
    }
    follow();
    lines.flush();
    const code = exitCode();
    const output = existsSync(outFile) ? readFileSync(outFile, "utf8") : "";
    report.write(`command: BUILD_HEAP_MB=1536 npm run build:hosting\nexit code: ${code}, ${Math.round((now() - startedAt) / 1000)} s\n--- output ---\n${output}--- end ---`);
    if (code !== 0) {
      say(`The build failed (exit code ${code}). Last lines:\n${output.trim().split("\n").slice(-30).join("\n")}`);
      throw new Stopped("The build failed. The running site was not changed by a failed build (see the lines above).");
    }
  }

  async function checkResult(beforeId) {
    report.heading("Checks of the new build");
    const after = readBuildId();
    if (!after) throw new Stopped("There is no .next/BUILD_ID after the build.");
    if (beforeId && after.id === beforeId.id) throw new Stopped(`BUILD_ID did not change (${after.id}): the new build was not installed.`);
    if (Date.now() - after.modified > BUILD_ID_MAX_AGE_MS) throw new Stopped(`BUILD_ID ${after.id} is older than ${BUILD_ID_MAX_AGE_MS / 60_000} minutes.`);
    say(`BUILD_ID ${beforeId?.id ?? "none"} -> ${after.id}`);

    const set = readSet(role);
    if (!set || set.problem) throw new Stopped(`The copy made at the start is not usable now: ${set?.problem ?? "none found"}`);
    say(`Database copy ${set.ts} is intact (${set.ageMinutes} minutes old).`);

    const base = env.SITE_URL?.replace(/\/+$/, "");
    if (!base) {
      say("SITE_URL is not set: pages were not asked for. Open the site yourself.");
      return;
    }
    const allowed = OK_STATUSES[role];
    const until = Date.now() + httpWindowMs;
    for (const pathName of HTTP_PATHS) {
      let attempt = 0;
      for (;;) {
        attempt += 1;
        const raw = await fetchStatus(`${base}${pathName}`);
        const { status, closedPage, error } = typeof raw === "number" ? { status: raw } : raw;
        report.write(`  ${base}${pathName}: ${status}${error ? ` (${error})` : ""}${closedPage === false ? " (a 503 that is not the closed-site page)" : ""} (attempt ${attempt})`);
        // A 503 counts only when it is the site's own closed page ("Apkope"); a crashed site answers 503 too.
        if (allowed.includes(status) && closedPage !== false) {
          say(`${pathName}: ${status}${status === 200 ? "" : " (expected for the closed test site)"}`);
          break;
        }
        if (Date.now() > until) throw new Stopped(`${base}${pathName} answered ${status}${error ? ` (${error})` : ""}${closedPage === false ? " (not the closed-site page)" : ""}, expected ${allowed.join(" or ")}, for ${Math.round(httpWindowMs / 1000)} seconds.`);
        await sleep(HTTP_RETRY_MS);
      }
    }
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

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  try {
    const options = parseArgs(process.argv.slice(2));
    let active = null;
    // Ctrl+C or a closed terminal page: leave a line in the report saying where the run was.
    for (const signal of ["SIGINT", "SIGHUP", "SIGTERM"]) {
      process.on(signal, () => {
        active?.write(`\nINTERRUPTED by ${signal} during: ${active.lastHeading}. Check what that step left (docs/hosting.md) before running again.`);
        process.exit(130);
      });
    }
    process.exitCode = await deployUpdate({ options, onReport: (created) => { active = created; } });
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
