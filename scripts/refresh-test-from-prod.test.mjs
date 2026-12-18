import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { isSiteUp, parseArgs, productionEnv, readSnapshot, refreshTest, testProcesses } from "./refresh-test-from-prod.mjs";

const SECRET = "s3cr3t-value-123456";
const SHA = "a".repeat(64);
const SET = "t0-20261218-080913";

/** A fake hosting account: the test and production folders, production's Node environment and a `run` that answers
 *  like the shell would for the snapshot, the install and the check. */
function account({ processes = [], snapshot = {}, failing = {}, pages = [{ status: 503, title: "Apkope — AFA Olaine", closedPage: true }], respawn = true, checkText = "The installation is complete and matches its set.\n" } = {}) {
  const home = realpathSync(mkdtempSync(path.join(tmpdir(), "refresh-test-")));
  const root = path.join(home, "repositories", "afa_olaine_test");
  const prodRoot = path.join(home, "repositories", "afa_olaine");
  const prodActivate = path.join(home, "nodevenv", "repositories", "afa_olaine", "24", "bin", "activate");
  mkdirSync(root, { recursive: true });
  mkdirSync(prodRoot, { recursive: true });
  mkdirSync(path.dirname(prodActivate), { recursive: true });
  writeFileSync(prodActivate, "# fake\n");
  const folder = path.join(home, "afa_olaine-backups", SET);
  const calls = [];
  const kills = [];
  let entries = processes.map(([pid, app]) => ({ pid, args: `Passenger NodeApp: ${app === "test" ? root : prodRoot}` }));
  const snapshotJson = JSON.stringify({
    operation: "t0", role: "prod", set: SET, targets: [folder, path.join(folder, "app.db")],
    copy: { database: { sha256: SHA, integrity: "ok", userVersion: 1 }, uploads: { files: 66 } }, ...snapshot,
  }, null, 2);
  async function run(command, args, options = {}) {
    calls.push({ command: path.basename(command), args, cwd: options.cwd, env: options.env });
    const joined = args.join(" ");
    for (const [needle, code] of Object.entries(failing)) if (joined.includes(needle)) return { code, output: `${needle} exploded ${SECRET}\n` };
    if (joined.includes("t0 --role prod")) return { code: 0, output: `${snapshotJson}\n` };
    if (joined.includes("check-install")) return { code: 0, output: checkText };
    if (joined.includes(" install ") || args.includes("install")) return { code: 0, output: '{ "state": "x" }\n' };
    return { code: 0, output: "" };
  }
  const pageQueue = [...pages];
  const base = {
    root, home,
    env: { SITE_URL: "https://test.example/", SESSION_SECRET: SECRET, CL_APP_ROOT: "repositories/afa_olaine_test", PATH: "/bin" },
    execPath: "/fake/node",
    interactive: false,
    checkEnv: () => ({ onHost: true }),
    listEntries: () => {
      const answer = entries.slice();
      return answer;
    },
    kill: (pid, signal) => {
      kills.push([pid, signal]);
      entries = entries.filter((entry) => entry.pid !== pid);
      if (respawn) entries = [...entries, { pid: 9001, args: `Passenger NodeApp: ${root}` }];
    },
    run,
    fetchPage: async () => (pageQueue.length > 1 ? pageQueue.shift() : pageQueue[0]),
    sleep: async () => {},
    httpWindowMs: 50,
    respawnWindowMs: 50,
    print: () => {},
  };
  const log = path.join(home, "deploy-logs", "refresh.log");
  const go = (options = { yes: true }, overrides = {}) => refreshTest({ options: { ...options, log }, ...base, ...overrides });
  return { go, calls, kills, log, root, prodRoot, prodActivate, folder, home, setEntries: (value) => { entries = value; }, base };
}

test("parseArgs takes --yes, --dry-run and --log and refuses anything else", () => {
  assert.deepEqual(parseArgs([]), { yes: false, dryRun: false, log: null });
  assert.deepEqual(parseArgs(["--yes", "--dry-run", "--log", "x.log"]), { yes: true, dryRun: true, log: "x.log" });
  assert.throws(() => parseArgs(["--role", "prod"]), /Unknown argument/);
  assert.throws(() => parseArgs(["--log"]), /needs a value/);
});

test("testProcesses counts only the test site's own application folder, never production's", () => {
  const entries = [
    { pid: 1, args: "Passenger NodeApp: /home/x/repositories/afa_olaine" },
    { pid: 2, args: "Passenger NodeApp: /home/x/repositories/afa_olaine_test" },
    { pid: 3, args: "node something afa_olaine_test" },
  ];
  assert.deepEqual(testProcesses(entries, "/home/x/repositories/afa_olaine_test").map((entry) => entry.pid), [2]);
});

test("productionEnv drops the test site's environment variables and its Node folder from PATH", () => {
  const home = "/home/x";
  const clean = productionEnv({ HOME: home, CL_APP_ROOT: "repositories/afa_olaine_test", CL_VIRTUAL_ENV: "v", VIRTUAL_ENV: "v", npm_config_x: "1", PATH: `${home}/nodevenv/repositories/afa_olaine_test/24/bin:/usr/bin` }, home, "afa_olaine_test");
  assert.deepEqual(Object.keys(clean).sort(), ["HOME", "PATH"]);
  assert.equal(clean.PATH, "/usr/bin");
});

test("readSnapshot accepts a finished intact production t0 and refuses everything else", () => {
  const ok = JSON.stringify({ operation: "t0", role: "prod", set: SET, targets: [`/h/b/${SET}`], copy: { database: { sha256: SHA, integrity: "ok", userVersion: 1 }, uploads: { files: 3 } } });
  assert.deepEqual(readSnapshot(`noise\n${ok}\n`), { set: SET, folder: `/h/b/${SET}`, sha256: SHA, photos: 3 });
  const bad = (patch) => JSON.stringify({ ...JSON.parse(ok), ...patch });
  assert.throws(() => readSnapshot("no json here"), /no result/);
  assert.throws(() => readSnapshot("{ broken }"), /could not be read/);
  assert.throws(() => readSnapshot(bad({ role: "test" })), /not a production t0/);
  assert.throws(() => readSnapshot(bad({ copy: { database: { sha256: SHA, integrity: "damaged", userVersion: 1 } } })), /integrity/);
  assert.throws(() => readSnapshot(bad({ copy: { database: { sha256: SHA, integrity: "ok", userVersion: 0 } } })), /schema 0/);
  assert.throws(() => readSnapshot(bad({ copy: { database: { sha256: "short", integrity: "ok", userVersion: 1 } } })), /no database hash/);
  assert.throws(() => readSnapshot(bad({ targets: ["relative/t0"] })), /no set folder/);
});

test("isSiteUp: the site's own pages count, Apache's 'Index of /' and a bare 503 do not", () => {
  assert.equal(isSiteUp({ status: 200, title: "AFA Olaine" }), true);
  assert.equal(isSiteUp({ status: 503, title: "Apkope — AFA Olaine", closedPage: true }), true);
  assert.equal(isSiteUp({ status: 401 }), true);
  assert.equal(isSiteUp({ status: 200, title: "Index of /" }), false);
  assert.equal(isSiteUp({ status: 503, closedPage: false }), false);
  assert.equal(isSiteUp({ status: 0, error: "ECONNREFUSED" }), false);
  assert.equal(isSiteUp({ status: 404 }), false);
});

test("a full refresh: snapshot as production, install naming the live process, check, end it, a new one starts", async () => {
  const a = account({ processes: [[1405383, "test"], [777, "prod"]] });
  assert.equal(await a.go(), 0);
  const [snapshot, install, check] = a.calls;
  assert.equal(snapshot.command, "bash");
  assert.deepEqual(snapshot.args.slice(2), ["bash", a.prodActivate, a.prodRoot]);
  assert.equal(snapshot.env.CL_APP_ROOT, undefined, "the test site's environment must not reach the production command");
  assert.equal(snapshot.cwd, a.prodRoot);
  assert.deepEqual(install.args.slice(1, 3), ["install", a.folder]);
  assert.ok(install.args.includes("--role") && install.args[install.args.indexOf("--role") + 1] === "test");
  assert.equal(install.args[install.args.indexOf("--expect") + 1], SHA);
  assert.equal(install.args[install.args.indexOf("--lingering-pid") + 1], "1405383");
  assert.ok(install.args.includes("--app-stopped"));
  assert.ok(check.args.includes("check-install"));
  assert.deepEqual(a.kills, [[1405383, "SIGTERM"]]);
  const report = readFileSync(a.log, "utf8");
  assert.match(report, /Passenger started a new process, number 9001/);
  assert.match(report, /DONE\. The test site now holds production's copy t0-20261218-080913/);
  assert.ok(!report.includes(SECRET));
});

test("production's process is never ended and never named to the install", async () => {
  const a = account({ processes: [[1405383, "test"], [777, "prod"]] });
  await a.go();
  assert.ok(a.kills.every(([pid]) => pid !== 777));
  assert.ok(!a.calls.some((call) => call.args.includes("777")));
});

test("with no live process the install is not given --lingering-pid and nothing is ended", async () => {
  const a = account({ processes: [] });
  assert.equal(await a.go(), 0);
  assert.ok(!a.calls[1].args.includes("--lingering-pid"));
  assert.deepEqual(a.kills, []);
});

test("two live processes of the test site: refused before anything is written", async () => {
  const a = account({ processes: [[1, "test"], [2, "test"]] });
  assert.equal(await a.go(), 1);
  assert.deepEqual(a.calls, []);
  assert.match(readFileSync(a.log, "utf8"), /runs 2 processes/);
  assert.match(readFileSync(a.log, "utf8"), /Nothing on the test site was changed/);
});

test("a dry run checks and prints the plan, and runs nothing", async () => {
  const a = account({ processes: [[5, "test"]] });
  assert.equal(await a.go({ dryRun: true }), 0);
  assert.deepEqual(a.calls, []);
  assert.deepEqual(a.kills, []);
  assert.match(readFileSync(a.log, "utf8"), /Dry run: nothing was changed/);
});

test("it refuses to run in production's folder", async () => {
  const a = account();
  const prod = a.prodRoot;
  assert.equal(await a.go({ yes: true }, { root: prod }), 1);
  assert.deepEqual(a.calls, []);
  assert.match(readFileSync(a.log, "utf8"), /not the test site's folder/);
});

test("it refuses when the active environment is another site's (the check of the hosting environment throws)", async () => {
  const a = account({ processes: [[5, "test"]] });
  const code = await a.go({ yes: true }, { checkEnv: () => { throw new Error("The active environment belongs to afa_olaine"); } });
  assert.equal(code, 1);
  assert.deepEqual(a.calls, []);
  assert.deepEqual(a.kills, []);
});

test("answering q stops with code 2 and changes nothing; Enter alone is not a yes", async () => {
  const a = account({ processes: [[5, "test"]] });
  const answers = ["", "  ", "q"];
  const code = await a.go({ yes: false }, { interactive: true, ask: async () => answers.shift() });
  assert.equal(code, 2);
  assert.deepEqual(answers, []);
  assert.deepEqual(a.calls, []);
  assert.deepEqual(a.kills, []);
});

test("without a terminal and without --yes it refuses", async () => {
  const a = account();
  assert.equal(await a.go({ yes: false }), 1);
  assert.deepEqual(a.calls, []);
});

test("a failed snapshot installs nothing and ends nothing", async () => {
  const a = account({ processes: [[5, "test"]], failing: { "t0 --role prod": 1 } });
  assert.equal(await a.go(), 1);
  assert.equal(a.calls.length, 1);
  assert.deepEqual(a.kills, []);
  assert.ok(!readFileSync(a.log, "utf8").includes(SECRET));
});

test("a snapshot that did not pass the integrity check is not installed", async () => {
  const a = account({ processes: [[5, "test"]], snapshot: { copy: { database: { sha256: SHA, integrity: "damaged", userVersion: 1 } } } });
  assert.equal(await a.go(), 1);
  assert.equal(a.calls.length, 1);
  assert.deepEqual(a.kills, []);
});

test("a failed install does not end the live process and says the test site may be half installed", async () => {
  const a = account({ processes: [[5, "test"]], failing: { "--lingering-pid": 1 } });
  assert.equal(await a.go(), 1);
  assert.deepEqual(a.kills, []);
  assert.match(readFileSync(a.log, "utf8"), /may be half installed/);
});

test("an incomplete installation is reported and the process is not ended", async () => {
  const a = account({ processes: [[5, "test"]], checkText: "The installation is not finished: photos are missing.\n" });
  assert.equal(await a.go(), 1);
  assert.deepEqual(a.kills, []);
});

test("a process that is already gone is not an error", async () => {
  const a = account({ processes: [[5, "test"]], respawn: false });
  const code = await a.go({ yes: true }, { kill: () => { throw Object.assign(new Error("no such process"), { code: "ESRCH" }); } });
  assert.equal(code, 0);
  assert.match(readFileSync(a.log, "utf8"), /already gone/);
});

test("no new process within the window is only a note: Passenger starts the site on the first request", async () => {
  const a = account({ processes: [[5, "test"]], respawn: false });
  assert.equal(await a.go(), 0);
  assert.match(readFileSync(a.log, "utf8"), /No new process yet/);
});

test("the page check waits through 'Index of /' and passes when the site's own page comes", async () => {
  const a = account({ processes: [[5, "test"]], pages: [{ status: 200, title: "Index of /" }, { status: 0, error: "ECONNREFUSED" }, { status: 200, title: "AFA Olaine" }] });
  assert.equal(await a.go({ yes: true }, { httpWindowMs: 5_000 }), 0);
});

test("a page that stays 'Index of /' fails the run, saying the copy is installed and to press Start App", async () => {
  const a = account({ processes: [[5, "test"]], pages: [{ status: 200, title: "Index of /" }] });
  assert.equal(await a.go(), 1);
  const report = readFileSync(a.log, "utf8");
  assert.match(report, /The copy IS installed/);
  assert.match(report, /Start App/);
});

test("without SITE_URL the page is not asked for, and that is said", async () => {
  const a = account({ processes: [[5, "test"]] });
  const code = await a.go({ yes: true }, { env: { ...a.base.env, SITE_URL: undefined } });
  assert.equal(code, 0);
  assert.match(readFileSync(a.log, "utf8"), /SITE_URL is not set/);
});
