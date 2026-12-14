import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { after, before, test } from "node:test";

import { createClient, type Client } from "@libsql/client";

import { createDiagnosticsBundle } from "@/lib/diagnostics/export";

import { createDiagnosticsFixture, type DiagnosticsFixture } from "../../../test/diagnostics-fixture";
import { SCENARIO_QUESTIONS, seedAcceptanceScenarios, type ScenarioIds } from "../../../test/diagnostics-scenarios";
import { unzip } from "../../../test/unzip";

// Acceptance of the diagnostics bundle: three questions about invented data, answered from the exported zip alone.
//
// Here the answers are found by queries over app.db and manifest.json, the way MANIFEST.md's "How to read" says.
// The final acceptance is with a new helper that has no access to the repositories: run
//   DIAGNOSTICS_ACCEPTANCE_OUT=<folder> npm test -- src/lib/diagnostics/acceptance.test.ts
// (or node --import tsx --import ./test/setup.ts --test src/lib/diagnostics/acceptance.test.ts), hand the zip written
// into that folder to the helper with SCENARIO_QUESTIONS, and compare its answers with the expected ones below.

let fixture: DiagnosticsFixture;
let ids: ScenarioIds;
let app: Client;
let manifest: { runs: { id: number; status: string; startedAt: string; connections: { sourceId: number; status: string; errorText: string | null }[] }[]; openProposals: { kind: string; sourceId: number; count: number }[] };

const rows = async (sql: string, args: (string | number)[] = []) => (await app.execute({ sql, args })).rows;

before(async () => {
  fixture = await createDiagnosticsFixture();
  ids = await seedAcceptanceScenarios(fixture);
  const { zip, fileName } = await createDiagnosticsBundle({
    database: fixture.database, databaseUrl: fixture.databaseUrl, forbiddenFolders: [], tempRoot: fixture.tempRoot,
  });
  const out = process.env.DIAGNOSTICS_ACCEPTANCE_OUT;
  if (out) {
    mkdirSync(out, { recursive: true });
    writeFileSync(path.join(out, fileName), zip);
  }
  const files = unzip(zip);
  const copyFile = path.join(fixture.folder, "exported.db");
  writeFileSync(copyFile, files.get("app.db")!);
  app = createClient({ url: `file:${copyFile}` });
  manifest = JSON.parse(files.get("manifest.json")!.toString("utf8"));
});
after(() => { app.close(); fixture.remove(); });

test(`1. ${SCENARIO_QUESTIONS[0]} Orange's list answered 503, so a shared game waits for a run that read both`, async () => {
  const run = manifest.runs.find((candidate) => candidate.id === ids.blackRun)!;
  const black = run.connections.find((connection) => connection.sourceId === fixture.sync.sources.black)!;
  const orange = run.connections.find((connection) => connection.sourceId === fixture.sync.sources.orange)!;
  assert.deepEqual([run.status, black.status, orange.status], ["partial", "success", "error"]);
  assert.equal(orange.errorText, "lapa 1 nav nolasīta: HTTP 503");
  const [request] = await rows("SELECT outcome, http_status FROM sync_requests WHERE run_id = ? AND source_id = ?", [ids.blackRun, fixture.sync.sources.orange]);
  assert.deepEqual([request.outcome, request.http_status], ["http_error", 503]);
  const [{ n: connections }] = await rows("SELECT count(*) AS n FROM game_sources WHERE game_id = ?", [ids.movedGame]);
  assert.equal(connections, 2, "the game is read by two connections");
  const [{ n: changes }] = await rows("SELECT count(*) AS n FROM audit_log WHERE table_name = 'games' AND record_key = ? AND actor = 'sync'", [String(ids.movedGame)]);
  assert.equal(changes, 0, "no change was written: the game waits for a run that read both");
});

test(`2. ${SCENARIO_QUESTIONS[1]} The admin did; the old time is only a question`, async () => {
  const [change] = await rows(
    "SELECT actor, created_at, before_json, after_json FROM audit_log WHERE table_name = 'games' AND record_key = ? AND action = 'update' ORDER BY id DESC LIMIT 1",
    [String(ids.timeGame)],
  );
  assert.equal(change.actor, "admin");
  assert.deepEqual([JSON.parse(String(change.before_json)).start_time, JSON.parse(String(change.after_json)).start_time], ["12:00", "14:00"]);
  const [{ created_at: asked }] = await rows("SELECT created_at FROM sync_proposals WHERE game_id = ?", [ids.timeGame]);
  assert.ok(Number(change.created_at) < Number(asked), "the hand change is dated before the question that sees it");
  const [question] = await rows("SELECT kind, status, after_json FROM sync_proposals WHERE game_id = ?", [ids.timeGame]);
  assert.deepEqual([question.kind, question.status], ["manual_differs", "open"]);
  assert.equal(JSON.parse(String(question.after_json)).start_time, "12:00", "the source's value is kept in the question");
  assert.ok(manifest.openProposals.some((entry) => entry.kind === "manual_differs" && entry.sourceId === fixture.sync.sources.black && entry.count === 1));
});

test(`3. ${SCENARIO_QUESTIONS[2]} One row of the Black list was not understood (an unknown result mark); Orange read fine and no game went missing`, async () => {
  const run = manifest.runs.find((candidate) => candidate.id === ids.partialRun)!;
  assert.equal(run.status, "partial");
  const byConnection = Object.fromEntries(run.connections.map((connection) => [connection.sourceId, connection]));
  assert.equal(byConnection[fixture.sync.sources.black].status, "partial");
  assert.equal(byConnection[fixture.sync.sources.black].errorText, "lapa 1: 1 nenolasīti ieraksti (unknownResultMark)");
  assert.equal(byConnection[fixture.sync.sources.orange].status, "success");
  const [{ n }] = await rows("SELECT count(*) AS n FROM sync_proposals WHERE kind = 'game_missing' AND source_id = ?", [fixture.sync.sources.black]);
  assert.equal(n, 0, "no 'game missing' for the partial connection");
});
