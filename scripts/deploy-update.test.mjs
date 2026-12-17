import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { deployUpdate, freeMegabytes, lineBuffer, parseArgs, pinnedPackage, redactor } from "./deploy-update.mjs";

const SECRET = "s3cr3t-value-123456";
const MANIFEST = (version) => JSON.stringify({ dependencies: { "@olaine/database": `npm:@example/database@${version}` } });

/** A fake hosting account with the test site's folder; `run` answers like git, df, npm and db-ops would. */
function account({ role = "test", branch = "main", behind = 1, installed = "1.0.0-rc.1", pinned = "1.0.0", dirty = "", failing = {}, builds = [], dfFree = 5_242_880 } = {}) {
  const home = realpathSync(mkdtempSync(path.join(tmpdir(), "deploy-update-")));
  const folder = role === "test" ? "afa_olaine_test" : "afa_olaine";
  const root = path.join(home, "repositories", folder);
  mkdirSync(path.join(root, "node_modules", "@olaine", "database"), { recursive: true });
  mkdirSync(path.join(root, ".next"), { recursive: true });
  writeFileSync(path.join(root, "package.json"), MANIFEST(behind > 0 ? installed : pinned));
  writeFileSync(path.join(root, "node_modules", "@olaine", "database", "package.json"), JSON.stringify({ version: installed }));
  writeFileSync(path.join(root, ".next", "BUILD_ID"), "old-build");
  const calls = [];
  const state = { behind, installed, pinned };
  async function run(command, args, options = {}) {
    const line = [command === base.execPath ? "node" : command, ...args.map((a) => path.relative(root, a).startsWith("..") ? a : path.relative(root, a))].join(" ");
    calls.push(line);
    const reply = (code, output = "") => {
      if (!options.quiet && output) options.onLine?.(output);
      return { code, output };
    };
    for (const [needle, code] of Object.entries(failing)) if (line.includes(needle)) return reply(code, `${needle} exploded\nline two ${SECRET}\n`);
    if (command === "git") {
      const [sub, ...rest] = args;
      if (sub === "status") return reply(0, dirty);
      if (sub === "branch") return reply(0, `${branch}\n`);
      if (sub === "fetch") return reply(0);
      if (sub === "rev-parse") return reply(0, rest.includes(`origin/${branch}`) ? "bbb2222\n" : "aaa1111\n");
      if (sub === "rev-list") return reply(0, `${rest.includes(`HEAD..origin/${branch}`) ? state.behind : 0}\n`);
      if (sub === "log") return reply(0, "bbb2222 a new commit\n");
      if (sub === "show") return reply(0, MANIFEST(state.pinned));
      if (sub === "pull") { state.behind = 0; return reply(0, "Fast-forward\n"); }
      if (sub === "diff") return reply(0, "package.json\npackage-lock.json\n");
    }
    if (command === "df") return reply(0, `Filesystem 1024-blocks Used Available Capacity Mounted on\n/dev/x 9999999 1 ${dfFree} 1% /\n`);
    if (command === "crontab") return reply(0, `30 3 * * * node scripts/db-ops.mjs nightly --role ${role}\n15 */6 * * * curl -H "Authorization: Bearer ${SECRET}" sync-fixtures\n`);
    if (command === "npm" && args[0] === "view") return reply(0, `${state.pinned}\n`);
    if (command === "npm" && args[0] === "install") {
      writeFileSync(path.join(root, "node_modules", "@olaine", "database", "package.json"), JSON.stringify({ version: state.pinned }));
      return reply(0, "added 1 package\n");
    }
    return reply(0, "ok\n");
  }
  const reportFile = path.join(home, "deploy-logs", "report.log");
  const base = {
    root, home,
    env: { NODE_AUTH_TOKEN: SECRET, SITE_URL: "https://site.example", CRON_SECRET: "another-secret-654321" },
    execPath: path.join(home, "nodevenv", "repositories", folder, "24", "bin", "node"),
    nodeVersion: "v24.1.0",
    interactive: false,
    run,
    findBuilds: () => builds,
    checkEnv: () => ({ onHost: true, database: path.join(home, `${folder}-data`, "app.db") }),
    readSet: () => ({ ts: "manual-20261215-100000", ageMinutes: 1, restoreDatabase: "node scripts/db-ops.mjs install SET --role test" }),
    findMismatches: () => {
      const version = JSON.parse(readFileSync(path.join(root, "node_modules", "@olaine", "database", "package.json"), "utf8")).version;
      return version === state.pinned ? [] : [`@olaine/database: installed ${version}, package.json pins ${state.pinned}`];
    },
    fetchStatus: async () => (role === "prod" ? 200 : 503),
    sleep: async () => {},
    print: () => {},
    argv1: path.join(root, "scripts", "deploy-update.mjs"),
    startBuild: ({ outFile, codeFile }) => {
      writeFileSync(outFile, "building...\nBuild installed\n");
      writeFileSync(path.join(root, ".next", "BUILD_ID"), "new-build");
      writeFileSync(codeFile, "0\n");
    },
    buildPollMs: 1,
    httpWindowMs: 20,
  };
  return { home, root, calls, base, reportFile, state, report: () => readFileSync(reportFile, "utf8"), cleanup: () => rmSync(home, { recursive: true, force: true }) };
}

const opts = (a, extra = {}) => ({ role: "test", branch: "main", yes: true, dryRun: false, afterPull: false, from: null, log: a.reportFile, ...extra });
const writing = (calls) => calls.filter((c) => /db-ops\.mjs backup|git pull|npm install|db:migrate/.test(c));

test("the redactor hides secret values, tokens and credentials in addresses and leaves normal text", () => {
  const hide = redactor({ NODE_AUTH_TOKEN: SECRET, SITE_URL: "https://site.example", SHORT_TOKEN: "abc" });
  const out = hide(`token ${SECRET} Bearer abcdefghijkl ghp_${"a".repeat(30)} https://user:pw123@host.example/x npm_${"b".repeat(20)} plain ok https://site.example`);
  assert.doesNotMatch(out, new RegExp(SECRET));
  assert.doesNotMatch(out, /abcdefghijkl|ghp_|pw123|npm_b/);
  assert.match(out, /plain ok https:\/\/site\.example/);
  assert.match(hide("short abc stays"), /abc stays/);
});

test("arguments: a role is required, unknown words are refused", () => {
  assert.deepEqual(parseArgs(["--role", "test", "--yes"]).yes, true);
  assert.throws(() => parseArgs([]), /--role test or --role prod/);
  assert.throws(() => parseArgs(["--role", "dev"]), /--role test or --role prod/);
  assert.throws(() => parseArgs(["--role", "test", "--force"]), /Unknown argument/);
  assert.throws(() => parseArgs(["--role"]), /needs a value/);
});

test("arguments: a work branch is for the test site only; production is always main", () => {
  assert.equal(parseArgs(["--role", "test"]).branch, "main");
  assert.equal(parseArgs(["--role", "test", "--branch", "season-stats"]).branch, "season-stats");
  assert.equal(parseArgs(["--role", "prod", "--branch", "main"]).branch, "main");
  assert.throws(() => parseArgs(["--role", "prod", "--branch", "season-stats"]), /test site only/);
  assert.throws(() => parseArgs(["--role", "test", "--branch", "--yes"]), /needs a value/);
  assert.throws(() => parseArgs(["--role", "test", "--branch", "-x"]), /needs a value|not a usable branch name/);
  assert.throws(() => parseArgs(["--role", "test", "--branch", "a b;rm"]), /not a usable branch name/);
});

test("a work branch on the test site: checks and the pull follow that branch, and the restart keeps it", async () => {
  const a = account({ branch: "season-stats" });
  try {
    let restartArgs = null;
    const code = await deployUpdate({ ...a.base, options: opts(a, { branch: "season-stats" }), restartSelf: (args) => { restartArgs = args; return 0; } });
    assert.equal(code, 0);
    assert.ok(a.calls.includes("git pull --ff-only origin season-stats"));
    assert.deepEqual(restartArgs.slice(restartArgs.indexOf("--branch"), restartArgs.indexOf("--branch") + 2), ["--branch", "season-stats"]);
    assert.match(a.report(), /branch: season-stats/);
  } finally { a.cleanup(); }
});

test("the folder must stand on the branch asked for: main is refused when a work branch is asked, and the other way round", async () => {
  for (const [onBranch, asked] of [["main", "season-stats"], ["season-stats", "main"]]) {
    const a = account({ branch: onBranch });
    try {
      const code = await deployUpdate({ ...a.base, options: opts(a, { branch: asked }) });
      assert.equal(code, 1);
      assert.deepEqual(writing(a.calls), []);
      assert.match(a.report(), new RegExp(`on the branch "${onBranch}", not ${asked}`));
    } finally { a.cleanup(); }
  }
});

test("helpers read the pinned package and the free space", () => {
  assert.deepEqual(pinnedPackage(MANIFEST("1.0.0")), { name: "@example/database", version: "1.0.0" });
  assert.equal(pinnedPackage("{}"), null);
  assert.equal(freeMegabytes("Filesystem 1024-blocks Used Available Capacity Mounted\n/dev/x 100 1 2048 1% /"), 2);
  assert.equal(freeMegabytes("nonsense"), null);
});

test("dry run only reads: no copy, pull, install or migration, and the plan is printed", async () => {
  const a = account();
  try {
    const code = await deployUpdate({ ...a.base, options: opts(a, { dryRun: true }) });
    assert.equal(code, 0);
    assert.deepEqual(writing(a.calls), []);
    assert.match(a.report(), /Plan/);
    assert.match(a.report(), /Dry run: nothing was changed/);
  } finally { a.cleanup(); }
});

test("the first run makes the copy, pulls and starts itself again with the new code and the same report", async () => {
  const a = account();
  try {
    let restartArgs = null;
    const code = await deployUpdate({ ...a.base, options: opts(a), restartSelf: (args) => { restartArgs = args; return 0; } });
    assert.equal(code, 0);
    assert.deepEqual(writing(a.calls).map((c) => c.split(" ")[0] + " " + c.split(" ")[1]), ["node scripts/db-ops.mjs", "git pull"]);
    assert.ok(restartArgs.includes("--after-pull"));
    assert.deepEqual(restartArgs.slice(restartArgs.indexOf("--from"), restartArgs.indexOf("--from") + 2), ["--from", "aaa1111"]);
    assert.ok(restartArgs.includes(a.reportFile));
    assert.ok(restartArgs.includes("--yes"));
    assert.match(a.report(), /restore command: node scripts\/db-ops\.mjs install SET --role test/);
  } finally { a.cleanup(); }
});

test("after the pull: install, migrate, build and the checks run in that order and the run ends DONE", async () => {
  const a = account();
  try {
    a.state.behind = 0;
    const code = await deployUpdate({ ...a.base, options: opts(a, { afterPull: true, from: "aaa1111", set: "manual-20261215-100000" }) });
    assert.equal(code, 0, a.report());
    const order = writing(a.calls).map((c) => c.split(" ").slice(0, 3).join(" "));
    assert.deepEqual(order, ["npm install", "npm run db:migrate"]);
    const report = a.report();
    assert.match(report, /BUILD_ID old-build -> new-build/);
    assert.match(report, /DONE/);
    assert.match(report, /\/sitemap\.xml: 503 \(expected for the closed test site\)/);
    assert.doesNotMatch(report, new RegExp(SECRET));
    assert.doesNotMatch(report, /another-secret-654321/);
  } finally { a.cleanup(); }
});

test("a folder that is not the asked site is refused before anything is written", async () => {
  const a = account({ role: "prod" });
  try {
    const code = await deployUpdate({ ...a.base, options: opts(a, { role: "test" }) });
    assert.equal(code, 1);
    assert.deepEqual(writing(a.calls), []);
    assert.match(a.report(), /Refused, nothing was changed/);
    assert.match(a.report(), /prod site, but --role test/);
  } finally { a.cleanup(); }
});

test("each wrong starting condition is named: node, local changes, running build, low disk, missing token", async () => {
  const cases = [
    [{ nodeVersion: "v18.0.0" }, {}, /Node 24/],
    [{ findBuilds: () => [{ pid: 7, elapsed: "01:00" }] }, {}, /Another build is running \(pid 7/],
    [{}, { dirty: " M scripts/db-ops.mjs\n" }, /local changes:\s+M scripts\/db-ops\.mjs/],
    [{}, { dfFree: 1024 }, /Only 1 MB free/],
    [{ env: { SITE_URL: "https://site.example" } }, {}, /NODE_AUTH_TOKEN is not set/],
  ];
  for (const [override, accountOptions, expected] of cases) {
    const a = account(accountOptions);
    try {
      const code = await deployUpdate({ ...a.base, ...override, options: opts(a) });
      assert.equal(code, 1);
      assert.match(a.report(), expected);
      assert.deepEqual(writing(a.calls), []);
    } finally { a.cleanup(); }
  }
});

test("Passenger's tmp/ folder does not count as a local change", async () => {
  const a = account({ dirty: "?? tmp/\n" });
  try {
    assert.equal(await deployUpdate({ ...a.base, options: opts(a, { dryRun: true }) }), 0);
  } finally { a.cleanup(); }
});

test("a registry that does not give the package stops the run with the registry's answer", async () => {
  const a = account({ failing: { "npm view": 1 } });
  try {
    assert.equal(await deployUpdate({ ...a.base, options: opts(a) }), 1);
    assert.match(a.report(), /registry does not give @example\/database@1\.0\.0/);
    assert.doesNotMatch(a.report(), new RegExp(SECRET));
    assert.deepEqual(writing(a.calls), []);
  } finally { a.cleanup(); }
});

test("a failing migration stops with --yes: the last lines are shown, the secret is hidden and no build starts", async () => {
  const a = account();
  try {
    const failing = account({ failing: { "db:migrate": 3 } });
    try {
      failing.state.behind = 0;
      let startedBuild = false;
      const failed = await deployUpdate({ ...failing.base, options: opts(failing, { afterPull: true }), startBuild: () => { startedBuild = true; }, findMismatches: () => [] });
      assert.equal(failed, 1);
      assert.equal(startedBuild, false);
      const report = failing.report();
      assert.match(report, /"Database check and migration" failed \(exit code 3\)/);
      assert.match(report, /db:migrate exploded/);
      assert.match(report, /npm run build:rollback/);
      assert.doesNotMatch(report, new RegExp(SECRET));
    } finally { failing.cleanup(); }
  } finally { a.cleanup(); }
});

test("a failed build and an unchanged BUILD_ID are both reported as stops", async () => {
  const a = account();
  try {
    a.state.behind = 0;
    const failed = await deployUpdate({ ...a.base, options: opts(a, { afterPull: true }), findMismatches: () => [], startBuild: ({ outFile, codeFile }) => { writeFileSync(outFile, "Error: out of memory\n"); writeFileSync(codeFile, "1\n"); } });
    assert.equal(failed, 1);
    assert.match(a.report(), /The build failed \(exit code 1\)/);
  } finally { a.cleanup(); }
  const b = account();
  try {
    b.state.behind = 0;
    const same = await deployUpdate({ ...b.base, options: opts(b, { afterPull: true }), findMismatches: () => [], startBuild: ({ outFile, codeFile }) => { writeFileSync(outFile, "fine\n"); writeFileSync(codeFile, "0\n"); } });
    assert.equal(same, 1);
    assert.match(b.report(), /BUILD_ID did not change/);
  } finally { b.cleanup(); }
});

test("pages that keep answering wrong end the run; pages that recover pass", async () => {
  const a = account({ role: "prod" });
  try {
    a.state.behind = 0;
    const code = await deployUpdate({ ...a.base, options: opts(a, { role: "prod", afterPull: true }), findMismatches: () => [], fetchStatus: async () => 404 });
    assert.equal(code, 1);
    assert.match(a.report(), /answered 404, expected 200/);
  } finally { a.cleanup(); }
  const b = account({ role: "prod" });
  try {
    b.state.behind = 0;
    let n = 0;
    const code = await deployUpdate({ ...b.base, options: opts(b, { role: "prod", afterPull: true }), findMismatches: () => [], fetchStatus: async () => (n++ < 2 ? 404 : 200) });
    assert.equal(code, 0, b.report());
    assert.match(b.report(), /\/: 200/);
  } finally { b.cleanup(); }
});

test("with questions: q before the start stops with code 2 and writes nothing; s skips the copy; r retries a failed step", async () => {
  const a = account();
  try {
    const code = await deployUpdate({ ...a.base, interactive: true, ask: async () => "q", options: opts(a, { yes: false }) });
    assert.equal(code, 2);
    assert.deepEqual(writing(a.calls), []);
  } finally { a.cleanup(); }

  const b = account();
  try {
    const answers = ["", "y", "s", "n"];
    const code = await deployUpdate({ ...b.base, interactive: true, ask: async () => answers.shift() ?? "q", options: opts(b, { yes: false }) });
    assert.equal(code, 2);
    assert.deepEqual(writing(b.calls), []);
    assert.match(b.report(), /Skipped: Database copy/);
  } finally { b.cleanup(); }

  const c = account();
  try {
    c.state.behind = 0;
    let migrations = 0;
    const answers = ["y", "y", "r", "y", "y", "y", "y"];
    const inner = c.base.run;
    const code = await deployUpdate({
      ...c.base, interactive: true, findMismatches: () => [], ask: async () => answers.shift() ?? "",
      run: (command, args, o) => (args.includes("db:migrate") && migrations++ === 0 ? Promise.resolve({ code: 1, output: "busy\n" }) : inner(command, args, o)),
      options: opts(c, { yes: false, afterPull: true }),
    });
    assert.equal(code, 0, c.report());
    assert.equal(migrations, 2);
  } finally { c.cleanup(); }
});

test("without a terminal and without --yes it refuses to start", async () => {
  const a = account();
  try {
    const code = await deployUpdate({ ...a.base, interactive: false, options: opts(a, { yes: false }) });
    assert.equal(code, 1);
    assert.match(a.report(), /no terminal to answer in/);
    assert.deepEqual(writing(a.calls), []);
  } finally { a.cleanup(); }
});

test("the report is one file in the account's deploy-logs folder when no path is given", async () => {
  const a = account();
  try {
    await deployUpdate({ ...a.base, options: opts(a, { dryRun: true, log: null }), now: () => new Date("2026-12-15T10:00:00Z") });
    assert.deepEqual(readdirSync(path.join(a.home, "deploy-logs")), ["afa_olaine_test-test-20261215-100000.log"]);
  } finally { a.cleanup(); }
});

test("a rewritten package-lock.json is normal: it is put back before the pull, and other changes still refuse", async () => {
  const a = account({ dirty: " M package-lock.json\n?? tmp/\n" });
  try {
    let restarted = false;
    const code = await deployUpdate({ ...a.base, options: opts(a), restartSelf: () => { restarted = true; return 0; } });
    assert.equal(code, 0, a.report());
    const checkout = a.calls.findIndex((c) => c === "git checkout -- package-lock.json");
    const pull = a.calls.findIndex((c) => c === "git pull --ff-only origin main");
    assert.ok(checkout > -1 && pull > checkout);
    assert.equal(restarted, true);
  } finally { a.cleanup(); }
});

test("a failed commit count refuses instead of counting as zero", async () => {
  const a = account({ failing: { "rev-list": 128 } });
  try {
    assert.equal(await deployUpdate({ ...a.base, options: opts(a) }), 1);
    assert.match(a.report(), /git could not count the commits HEAD\.\.origin\/main/);
    assert.deepEqual(writing(a.calls), []);
  } finally { a.cleanup(); }
});

test("a second run after the pull still installs when the lock file changed since the last finished run", async () => {
  const a = account({ installed: "1.0.0", pinned: "1.0.0", behind: 0 });
  try {
    const stateFile = path.join(a.home, "deploy-logs", "afa_olaine_test-test.state.json");
    mkdirSync(path.dirname(stateFile), { recursive: true });
    writeFileSync(stateFile, JSON.stringify({ commit: "0ld0ld0" }));
    const code = await deployUpdate({ ...a.base, options: opts(a, { afterPull: true }) });
    assert.equal(code, 0, a.report());
    assert.ok(a.calls.includes("npm install"));
    assert.match(a.report(), /package\.json, package-lock\.json changed since 0ld0ld0/);
    assert.equal(JSON.parse(readFileSync(stateFile, "utf8")).commit, "aaa1111");
  } finally { a.cleanup(); }
  const b = account({ installed: "1.0.0", pinned: "1.0.0", behind: 0 });
  try {
    assert.equal(await deployUpdate({ ...b.base, options: opts(b, { afterPull: true }) }), 0, b.report());
    assert.ok(!b.calls.includes("npm install"));
  } finally { b.cleanup(); }
});

test("on the test site a 503 counts only when it is the site's own closed page", async () => {
  const a = account();
  try {
    a.state.behind = 0;
    const code = await deployUpdate({ ...a.base, options: opts(a, { afterPull: true }), findMismatches: () => [], fetchStatus: async () => ({ status: 503, closedPage: false }) });
    assert.equal(code, 1);
    assert.match(a.report(), /not the closed-site page/);
  } finally { a.cleanup(); }
  const b = account();
  try {
    b.state.behind = 0;
    assert.equal(await deployUpdate({ ...b.base, options: opts(b, { afterPull: true }), findMismatches: () => [], fetchStatus: async () => ({ status: 503, closedPage: true }) }), 0, b.report());
  } finally { b.cleanup(); }
});

test("a page that cannot be reached names the reason", async () => {
  const a = account({ role: "prod" });
  try {
    a.state.behind = 0;
    const code = await deployUpdate({ ...a.base, options: opts(a, { role: "prod", afterPull: true }), findMismatches: () => [], fetchStatus: async () => ({ status: 0, error: "ECONNREFUSED" }) });
    assert.equal(code, 1);
    assert.match(a.report(), /answered 0 \(ECONNREFUSED\)/);
  } finally { a.cleanup(); }
});

test("a build's exit code counts only when the file is complete", async () => {
  const a = account();
  try {
    a.state.behind = 0;
    let codeFile = null;
    const code = await deployUpdate({
      ...a.base, options: opts(a, { afterPull: true }), findMismatches: () => [],
      startBuild: ({ outFile, codeFile: file }) => { codeFile = file; writeFileSync(outFile, "out\n"); writeFileSync(file, ""); writeFileSync(path.join(a.root, ".next", "BUILD_ID"), "new-build"); },
      sleep: async () => { writeFileSync(codeFile, "0\n"); },
    });
    assert.equal(code, 0, a.report());
  } finally { a.cleanup(); }
});

test("only one update of a site at a time; a lock left by a dead process is cleared", async () => {
  const a = account();
  try {
    const lock = path.join(a.home, "deploy-logs", ".lock-afa_olaine_test");
    mkdirSync(lock, { recursive: true });
    writeFileSync(path.join(lock, "pid"), String(process.pid));
    assert.equal(await deployUpdate({ ...a.base, options: opts(a) }), 1);
    assert.match(a.report(), /Another update of this site is running/);
    assert.deepEqual(writing(a.calls), []);
    writeFileSync(path.join(lock, "pid"), "2147483000");
    assert.equal(await deployUpdate({ ...a.base, options: opts(a), restartSelf: () => 0 }), 0, a.report());
    assert.equal(existsSync(lock), false);
  } finally { a.cleanup(); }
});

test("live output is passed on in whole lines, so a secret cut between chunks is still hidden", () => {
  const hide = redactor({ NODE_AUTH_TOKEN: SECRET, SHORT_PASS: "ab12" });
  const out = [];
  const lines = lineBuffer((line) => out.push(hide(line)));
  lines.push(`token ${SECRET.slice(0, 8)}`);
  lines.push(`${SECRET.slice(8)} ok\nsecond`);
  lines.flush();
  assert.deepEqual(out, ["token [hidden] ok", "second"]);
  assert.equal(hide("pw ab12"), "pw [hidden]");
});
