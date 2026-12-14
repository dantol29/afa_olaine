// Runs the whole sync pipeline twice over saved real pages (a fake fetcher serves them) on a COPY of a database and
// prints only counts: never names, dates of birth or club names. The second run must change nothing.
//
// Run: AFA_SAMPLES_DIR=<folder with lff/, lff-games/, viola/ and optionally viola-all/> npm run sync:samples -- --scratch <folder> [--from <database file>]
//   --scratch <folder>  where the working copy `sync-samples.db` is made (created fresh at every run). The script writes
//                       to that file only and refuses a scratch folder that holds the --from file.
//   --from <file>       a database to copy into the scratch folder (the original is only read). Without it a new
//                       database with the 1.0.0 schema is made. Connections the copy lacks are made from the samples.
// Without AFA_SAMPLES_DIR (or when the folder is absent) the script says so and exits cleanly.
//
// It starts through `node --import ./test/setup.ts` (see the npm script): that file keeps the site's own database out of
// reach (in memory) and lets server-only modules load outside Next. Nothing is sent: letters are counted, not sent.
import { chmodSync, copyFileSync, existsSync, mkdirSync, rmSync } from "node:fs";
import path from "node:path";

import { count, eq, sql } from "drizzle-orm";

import { createDatabase } from "@olaine/database/client";
import { SCHEMA_STATEMENTS, SCHEMA_VERSION } from "@olaine/database/schema-sql";

import * as schema from "../../src/db/schema";
import { createSamplesFetcher } from "../../src/lib/sync/fetch";
import { VIOLA_HOSTS } from "../../src/lib/sync/registry";
import { scratchRefusal } from "../../src/lib/sync/samples-scratch";
import { runSync } from "../../src/lib/sync/pipeline";
import { noCheckpoint, type RunDeps } from "../../src/lib/sync/run/deps";
import { startSyncRun } from "../../src/lib/sync/run/start";

const SAMPLES_DIR = process.env.AFA_SAMPLES_DIR;
const WORKING_FILE = "sync-samples.db";
const WORKING_FILE_MODE = 0o600;
const CREATED_AT = Date.UTC(2026, 0, 1);
// A Viola link is taken from its own host only; the pages still come from the samples folder.
const PLACEHOLDER_VIOLA_ORIGIN = `https://${VIOLA_HOSTS[0]}`;
const CLUB_NAME = "AFA Olaine";

if (!SAMPLES_DIR || !existsSync(SAMPLES_DIR)) {
  console.log("sync:samples: AFA_SAMPLES_DIR is not set or the folder does not exist - skipped");
  process.exit(0);
}

function argument(name: string): string | undefined {
  const index = process.argv.indexOf(`--${name}`);
  return index === -1 ? undefined : process.argv[index + 1];
}

// The pipeline and the run starter log failures with `console.error(message, errorObject)`; such an object may carry
// text of a source page or a row. Here only the first line and the error code are printed.
const printedError = (value: unknown) => {
  const first = (value instanceof Error ? value.message : String(value)).split("\n")[0];
  const code = typeof value === "object" && value !== null && "code" in value ? ` [${String((value as { code: unknown }).code)}]` : "";
  return `${first}${code}`;
};
console.error = (...parts: unknown[]) => {
  process.stderr.write(`${parts.map((part) => (typeof part === "string" ? part : printedError(part))).join(" ")}\n`);
};

function fail(message: string): never {
  console.error(`sync:samples: ${message}`);
  process.exit(1);
}

const scratchArgument = argument("scratch");
if (!scratchArgument) fail("--scratch <folder> is required: the script writes only to a working copy made there");
const scratch = path.resolve(scratchArgument);
const fromArgument = argument("from");
const from = fromArgument ? path.resolve(fromArgument) : null;
if (from !== null && !existsSync(from)) fail("the --from database does not exist");
const workingPath = path.join(scratch, WORKING_FILE);
const refusal = scratchRefusal({ from, scratch, workingFile: workingPath });
if (refusal !== null) fail(refusal);

mkdirSync(scratch, { recursive: true });
for (const suffix of ["", "-wal", "-shm", "-journal"]) rmSync(`${workingPath}${suffix}`, { force: true });
if (from !== null) {
  copyFileSync(from, workingPath);
  chmodSync(workingPath, WORKING_FILE_MODE); // a copy of a read-only snapshot must be writable
}

const database = createDatabase({ url: `file:${workingPath}` });

/** A new database with the 1.0.0 schema, as a new installation makes it. */
async function applySchema() {
  for (const statement of SCHEMA_STATEMENTS) await database.run(sql.raw(statement));
  await database.run(sql.raw(`PRAGMA user_version = ${SCHEMA_VERSION}`));
}

const fetcher = createSamplesFetcher(SAMPLES_DIR);

/** One entry and one connection for every team page and every Viola season in the samples, when the copy has no connections. */
async function seedConnections() {
  const one = async <Row>(rows: Promise<Row[]>) => (await rows)[0];
  const at = { createdAt: CREATED_AT };
  const [sport] = (await database.select().from(schema.sports).where(eq(schema.sports.key, "football"))).slice(0, 1);
  const football = sport ?? (await one(database.insert(schema.sports).values({ key: "football", name: "Futbols", ...at }).returning()));
  const season = await one(database.insert(schema.seasons).values({ sportId: football.id, name: "samples", ...at }).returning());
  const connect = async (championshipName: string, entryName: string, type: "lff" | "viola", url: string) => {
    const championship = await one(database.insert(schema.championships).values({ seasonId: season.id, name: championshipName, ...at }).returning());
    const entry = await one(database.insert(schema.entries).values({ championshipId: championship.id, name: entryName, ...at }).returning());
    const source = await one(database.insert(schema.sources).values({ entryId: entry.id, type, isEnabled: true, isScheduled: true, ...at }).returning());
    await database.insert(schema.sourceLinks).values({ sourceId: source.id, name: type === "lff" ? "team" : "tournament", url, ...at });
  };
  for (const { cid, clubId } of fetcher.catalog.teams) {
    await connect(`LFF ${cid} ${clubId}`, `${CLUB_NAME} ${clubId}`, "lff", `https://lff.lv/klubi/sample-${clubId}/?cid=${cid}`);
  }
  for (const seasonId of fetcher.catalog.violaSeasons) {
    await connect(`Viola ${seasonId}`, CLUB_NAME, "viola", `${PLACEHOLDER_VIOLA_ORIGIN}/turnirs/?season=${seasonId}`);
  }
}

async function main() {
  if (from === null) await applySchema();
  const [{ connections }] = await database.select({ connections: count() }).from(schema.sources);
  if (connections === 0) await seedConnections();

  let letters = 0;
  let cacheResets = 0;
  const deps: RunDeps = {
    db: database as RunDeps["db"],
    now: Date.now,
    fetcher,
    mailTo: "tech@example.test",
    sendMail: async () => {
      letters += 1;
      return { sent: true };
    },
    checkpoint: noCheckpoint,
    resetCache: () => {
      cacheResets += 1;
    },
  };

  type CountedTable = typeof schema.games | typeof schema.gameSources | typeof schema.syncProposals | typeof schema.gameEvents
    | typeof schema.gameLineups | typeof schema.opponents | typeof schema.players;

  async function countRows() {
    const tableCount = async (table: CountedTable) => (await database.select({ total: count() }).from(table))[0].total;
    const byActor = await database.select({ actor: schema.auditLog.actor, total: count() }).from(schema.auditLog).groupBy(schema.auditLog.actor);
    const proposalsByKind = await database.select({ kind: schema.syncProposals.kind, status: schema.syncProposals.status, total: count() })
      .from(schema.syncProposals).groupBy(schema.syncProposals.kind, schema.syncProposals.status);
    return {
      games: await tableCount(schema.games),
      links: await tableCount(schema.gameSources),
      events: await tableCount(schema.gameEvents),
      lineups: await tableCount(schema.gameLineups),
      opponents: await tableCount(schema.opponents),
      players: await tableCount(schema.players),
      proposals: await tableCount(schema.syncProposals),
      journalByActor: Object.fromEntries(byActor.map((row) => [row.actor, row.total]).sort()),
      proposalsByKind: Object.fromEntries(proposalsByKind.map((row) => [`${row.kind}/${row.status}`, row.total]).sort()),
    };
  }

  type Counts = Awaited<ReturnType<typeof countRows>>;

  /** One whole run as the server does it: the lock, then the work, then the cache reset. */
  async function runOnce(label: string): Promise<Counts> {
    const started = Date.now();
    let later: (() => Promise<void>) | undefined;
    const requestsBefore = fetcher.requests.length;
    const answer = await startSyncRun({ kind: "all" }, null, deps, runSync, (callback) => {
      later = callback;
    });
    if (!("runId" in answer)) fail(`${label}: the run was refused (${Object.keys(answer).join(", ")} ${"refused" in answer ? answer.refused : ""})`);
    await later?.();
    const seconds = ((Date.now() - started) / 1000).toFixed(1);
    const [run] = await database.select().from(schema.syncRuns).where(eq(schema.syncRuns.id, answer.runId));
    const connectionRows = await database.select({ status: schema.syncRuns.status, total: count() }).from(schema.syncRuns)
      .where(sql`${schema.syncRuns.sourceId} IS NOT NULL AND ${schema.syncRuns.id} > ${answer.runId}`).groupBy(schema.syncRuns.status);
    const after = await countRows();
    console.log(`${label}: run ${run.status} in ${seconds} s, pages asked ${fetcher.requests.length - requestsBefore}, ` +
      `added ${run.addedCount}, changed ${run.autoChangedCount}, new questions ${run.proposalsCount}, letters so far ${letters}`);
    console.log(`    connection rows after this run, by status: ${connectionRows.map((row) => `${row.status} ${row.total}`).join(", ") || "none"}`);
    return after;
  }

  function printCounts(label: string, counts: Counts) {
    console.log(`${label}: games ${counts.games}, links ${counts.links}, events ${counts.events}, lineups ${counts.lineups}, ` +
      `opponents ${counts.opponents}, players ${counts.players}, questions ${counts.proposals}`);
    console.log(`    journal rows by actor: ${Object.entries(counts.journalByActor).map(([actor, total]) => `${actor} ${total}`).join(", ") || "none"}`);
    console.log(`    questions by kind/status: ${Object.entries(counts.proposalsByKind).map(([key, total]) => `${key} ${total}`).join(", ") || "none"}`);
  }

  const [{ total: connectionTotal }] = await database.select({ total: count() }).from(schema.sources);
  console.log(`sync:samples  working copy in the scratch folder; connections ${connectionTotal}`);
  const first = await runOnce("run 1");
  printCounts("after run 1", first);
  const second = await runOnce("run 2");
  printCounts("after run 2", second);
  const same = JSON.stringify(first) === JSON.stringify(second);
  console.log(same ? "run 2 changed nothing" : "run 2 CHANGED data: the two counts above differ");
  console.log(`cache resets ${cacheResets}`);
  process.exit(same ? 0 : 1);
}

main().catch((error) => {
  const cause = error instanceof Error && error.cause instanceof Error ? ` (${error.cause.message})` : "";
  console.error(`sync:samples: failed: ${error instanceof Error ? error.message.split("\n")[0] : error}${cause}`);
  process.exit(1);
});
