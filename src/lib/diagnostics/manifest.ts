import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";

import type { Client } from "@libsql/client";

import { SCHEMA_STATEMENTS, SCHEMA_VERSION } from "@olaine/database/schema-sql";
import { findSchemaProblems } from "@olaine/database/schema-checks";

import { describeEnvironment, type EnvironmentReport } from "@/lib/diagnostics/environment";
import { TABLE_MEANINGS } from "@/lib/diagnostics/table-meanings";
import { VOCABULARY_MARKDOWN } from "@/lib/diagnostics/vocabulary";

// The manifest of the diagnostics bundle: what a reader with only the exported file needs to answer questions about
// the data and the sync. Everything is read from the masked COPY, so the manifest and app.db agree and nothing the
// masking removed can come back through here. Values of environment variables never enter (environment.ts).

export const RUNS_SHOWN = 20;
export const REQUEST_DAYS = 7;
const MS_PER_DAY = 24 * 60 * 60 * 1000;
export const MANIFEST_FORMAT = 1;

type Row = Record<string, string | number | null>;

async function query(copy: Client, sql: string, args: (string | number | null)[] = []): Promise<Row[]> {
  const result = await copy.execute({ sql, args });
  return result.rows.map((row) => Object.fromEntries(result.columns.map((column, index) => [column, (row[index] ?? null) as string | number | null])));
}

const iso = (ms: number | null) => (ms === null ? null : new Date(ms).toISOString());
const num = (value: string | number | null) => Number(value ?? 0);

/** `dirty`: the working tree had uncommitted changes when built (null: unknown). */
export type BuildInfo = { buildId: string | null; commit: string | null; dirty: boolean | null; builtAt: string | null };

/** The build of the running site: `.next/BUILD_ID` and `.next/build-info.json` (written by scripts/build-hosting.mjs). */
export function readBuildInfo(root: string = process.cwd()): BuildInfo {
  const read = (file: string) => (existsSync(path.join(root, ".next", file)) ? readFileSync(path.join(root, ".next", file), "utf8") : null);
  const buildId = read("BUILD_ID")?.trim() || null;
  let commit: string | null = null;
  let builtAt: string | null = null;
  let dirty: boolean | null = null;
  const info = read("build-info.json");
  if (info) {
    try {
      const parsed = JSON.parse(info) as { commit?: unknown; builtAt?: unknown; dirty?: unknown };
      dirty = typeof parsed.dirty === "boolean" ? parsed.dirty : null;
      commit = typeof parsed.commit === "string" ? parsed.commit : null;
      builtAt = typeof parsed.builtAt === "string" ? parsed.builtAt : null;
    } catch { /* an unreadable file is the same as none */ }
  }
  return { buildId, commit, dirty, builtAt };
}

/** Name and version of the installed database package; null when it is not installed where expected. */
export function readPackageInfo(root: string = process.cwd()): { name: string; version: string } | null {
  const file = path.join(root, "node_modules", "@olaine", "database", "package.json");
  if (!existsSync(file)) return null;
  const parsed = JSON.parse(readFileSync(file, "utf8")) as { name?: string; version?: string };
  return { name: parsed.name ?? "unknown", version: parsed.version ?? "unknown" };
}

export function medianOf(sortedValues: readonly number[]): number | null {
  if (sortedValues.length === 0) return null;
  const middle = Math.floor(sortedValues.length / 2);
  return sortedValues.length % 2 === 1 ? sortedValues[middle] : Math.round((sortedValues[middle - 1] + sortedValues[middle]) / 2);
}

export type ManifestOptions = { now: number; buildRoot?: string; env?: Record<string, string | undefined>; droppedTables?: readonly string[] };

export async function buildManifest(copy: Client, options: ManifestOptions) {
  const { now } = options;
  const tableNames = (await query(copy, "SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name")).map((row) => String(row.name));
  const tables = [];
  for (const name of tableNames) {
    const [counted] = await query(copy, `SELECT count(*) AS rows FROM "${name.replaceAll('"', '""')}"`);
    tables.push({ name, rows: num(counted.rows), meaning: TABLE_MEANINGS[name] ?? "(no description: a table this version does not know)" });
  }

  const integrity = (await query(copy, "PRAGMA integrity_check")).map((row) => String(Object.values(row)[0]));
  const schemaProblems = await findSchemaProblems(copy);
  const [{ user_version: userVersion }] = await query(copy, "PRAGMA user_version");

  // Whole-run rows (no connection), newest first; the connection rows of a run are those after it and before the next
  // whole-run row, by number (the rows hold no link to their run).
  const runRows = await query(copy, "SELECT * FROM sync_runs WHERE source_id IS NULL ORDER BY id DESC LIMIT ?", [RUNS_SHOWN]);
  const runs = [];
  for (const run of runRows) {
    const [next] = await query(copy, "SELECT min(id) AS id FROM sync_runs WHERE source_id IS NULL AND id > ?", [num(run.id)]);
    const connectionRows = await query(
      copy,
      "SELECT * FROM sync_runs WHERE source_id IS NOT NULL AND id > ? AND (? IS NULL OR id < ?) ORDER BY id",
      [num(run.id), next.id, num(next.id)],
    );
    const describe = (row: Row) => ({
      id: num(row.id),
      sourceId: row.source_id === null ? null : num(row.source_id),
      status: String(row.status),
      startedAt: iso(num(row.started_at)),
      finishedAt: iso(row.finished_at === null ? null : num(row.finished_at)),
      durationMs: row.finished_at === null ? null : num(row.finished_at) - num(row.started_at),
      added: num(row.added_count),
      autoChanged: num(row.auto_changed_count),
      proposals: num(row.proposals_count),
      errorText: row.error_text,
      emailStatus: row.email_status,
    });
    runs.push({ ...describe(run), connections: connectionRows.map(describe) });
  }

  const openProposals = (await query(
    copy,
    "SELECT kind, source_id, count(*) AS count FROM sync_proposals WHERE status = 'open' GROUP BY kind, source_id ORDER BY kind, source_id",
  )).map((row) => ({ kind: String(row.kind), sourceId: num(row.source_id), count: num(row.count) }));

  const since = now - REQUEST_DAYS * MS_PER_DAY;
  const requestRows = await query(copy, "SELECT source_id, outcome, duration_ms, response_bytes FROM sync_requests WHERE started_at >= ? ORDER BY source_id", [since]);
  const requestLog = new Map<number | null, { requests: number; refused: number; outcomes: Record<string, number>; durations: number[]; bytes: number }>();
  for (const row of requestRows) {
    const key = row.source_id === null ? null : num(row.source_id);
    const entry = requestLog.get(key) ?? { requests: 0, refused: 0, outcomes: {}, durations: [], bytes: 0 };
    requestLog.set(key, entry);
    const outcome = String(row.outcome);
    entry.outcomes[outcome] = (entry.outcomes[outcome] ?? 0) + 1;
    // A refused address was never sent: counted apart, not in times and sizes (as on the Pieprasījumi screen).
    if (outcome === "refused") { entry.refused += 1; continue; }
    entry.requests += 1;
    entry.durations.push(num(row.duration_ms));
    entry.bytes += num(row.response_bytes);
  }
  const requests = [...requestLog.entries()].map(([sourceId, entry]) => {
    const sorted = [...entry.durations].sort((a, b) => a - b);
    return {
      sourceId, requests: entry.requests, outcomes: entry.outcomes, refused: entry.refused,
      medianMs: medianOf(sorted), longestMs: sorted.length > 0 ? sorted[sorted.length - 1] : null, bytes: entry.bytes,
    };
  });

  const linkRows = await query(copy, "SELECT source_id, name, url FROM source_links ORDER BY source_id, name");
  const connections = (await query(copy, `
    SELECT sources.id, sources.type, sources.is_scheduled, sources.entry_id, entries.name AS entry_name,
           championships.id AS championship_id, championships.name AS championship_name, seasons.name AS season_name
    FROM sources
    JOIN entries ON entries.id = sources.entry_id
    JOIN championships ON championships.id = entries.championship_id
    JOIN seasons ON seasons.id = championships.season_id
    ORDER BY sources.id`)).map((row) => ({
    id: num(row.id), type: String(row.type), scheduled: num(row.is_scheduled) === 1,
    entryId: num(row.entry_id), entryName: String(row.entry_name),
    championshipId: num(row.championship_id), championshipName: String(row.championship_name), seasonName: String(row.season_name),
    links: linkRows.filter((link) => num(link.source_id) === num(row.id)).map((link) => ({ name: String(link.name), url: String(link.url) })),
  }));

  const ignoredGames = (await query(copy, "SELECT id, source_type, external_id, label, created_at FROM sync_ignored_games ORDER BY id"))
    .map((row) => ({ id: num(row.id), sourceType: String(row.source_type), externalId: String(row.external_id), label: String(row.label), createdAt: iso(num(row.created_at)) }));

  const packageInfo = readPackageInfo(options.buildRoot);
  return {
    format: MANIFEST_FORMAT,
    exportedAt: new Date(now).toISOString(),
    exportedAtMs: now,
    build: readBuildInfo(options.buildRoot),
    package: {
      /** The npm copy installed in node_modules; the schema this site uses may be built from source and differ (see the hash). */
      installedNpmCopy: packageInfo,
      // The schema this version of the site expects: its version number and a hash of its statements. The copy's own
      // user_version is under `checks`; they should match.
      schemaVersionExpected: SCHEMA_VERSION,
      schemaHash: createHash("sha256").update(SCHEMA_STATEMENTS.join("\n")).digest("hex"),
    },
    checks: {
      userVersion: num(userVersion),
      integrityCheck: integrity,
      schemaProblems,
      masking: ["admin_login_limits emptied", "admin_users: login and name replaced by the user's number, email emptied, password hash emptied", "site_settings.email blanked and removed from journal rows of site_settings", "sync_runs.email_error cleared", "VACUUM after masking"],
    },
    tables,
    droppedUnknownTables: [...(options.droppedTables ?? [])],
    runs,
    openProposals,
    requestLog: { days: REQUEST_DAYS, connections: requests },
    connections,
    ignoredGames,
    environment: describeEnvironment(options.env) satisfies EnvironmentReport[],
    howToRead: HOW_TO_READ,
  };
}

export type Manifest = Awaited<ReturnType<typeof buildManifest>>;

/** Ready queries and the rules the sync follows, for a reader who has no access to the site's code. */
export const HOW_TO_READ = `
- app.db is a SQLite file (open with the sqlite3 command line or any SQLite viewer). Times in tables are epoch milliseconds (UTC); the site shows Europe/Riga.
- Who wrote a change: audit_log.actor ('admin' | 'sync' | 'system'); for 'sync', audit_log.actor_source_id -> sources.id is the connection. audit_log.actor_user_id -> admin_users.id is the person (the names are masked in this export): always set for 'admin', never for 'system', for 'sync' only when the person answered a question of the sync (empty: the background's own work). The journal holds no run number: find the run by time, between sync_runs.started_at of a whole-run row (source_id IS NULL) and the next whole-run row.
- A person's clicks that change no club data are audit_log rows of actor 'admin' about a sync table: sync_proposals 'update' (status open -> rejected, or back), sync_runs 'create' (a run started by hand; after_json source_ids lists the connections asked for, absent: the whole schedule), sync_ignored_games 'delete' (a deleted game returned to the sync; before_json is the removed row). The background's work on these tables is not journaled.
- History of a game: SELECT * FROM audit_log WHERE table_name = 'games' AND record_key = '<id>' ORDER BY id; its parts (events, lineups, sources) are rows of their own tables: add OR json_extract(coalesce(after_json, before_json), '$.game_id') = <id>.
- A field set by hand: the last audit_log row that changed the field has actor 'admin'. The sync does not overwrite it; it raises a 'manual_differs' proposal when the source says another value. A protocol replaced as a whole is an audit_log row whose after_json has "protocol": "replaced".
- Connection rows of sync_runs (source_id set) are not linked to their whole-run row: they belong to the run whose row number is the greatest lower than theirs (the "runs" list of the manifest already groups them this way).
- sync_requests.run_id points at the whole-run row. Its purpose/outcome/http_status/error_code tell how each page read went; the page text is never stored.
- A game shared by two connections (two rows in game_sources): the sync changes its date, start time, venue, score, penalties and status only in a run where every connection of the game that takes part was "read" AND listed that game. Taking part: the automatic ones (sources.is_scheduled = 1) and, in a save by hand, the one being saved; a connection read only by hand does not hold back the others. Otherwise these fields wait and no audit_log row appears for them (round, attendance and extra time do not need both). "Read" means the games list was fetched and understood at least in part: a connection with status partial counts if the game is in what was read; a connection with status error does not.
- game_sources.last_seen_at is set by every run for each connection that listed the game, also when the game's fields wait; it is not journaled. So an old value on one link and a recent one on the other shows which connection did not give the game.
- "Full read" (needed for a game_missing proposal): the connection's whole games list was read and understood: every page, no row left unread (a known result mark does not count as unread), and for Viola at least one row of our team. It is about the games list only: a connection row can be partial for another reason (squad read in part) with a full list. A cancelled game is never reported missing.
- Open questions: sync_proposals WHERE status = 'open', by kind.
- How often the sync runs: set by the host's cron, not recorded in the database. The site's hosting notes record every 6 hours (at :15); the admin can also start a run by hand, and in admin-only mode (SITE_ADMIN_ONLY=1) the scheduled runs are refused.
- How long history is kept: sync_requests 90 days (older rows are deleted at the end of a run); sync_runs and audit_log are not deleted by the site.
- audit_log holds changes made through the site (admin and sync) and the clicks above. Data loaded by the migration to schema 1.0.0 (one 'system' row with table_name 'database' for all of it) or by seeding has no creation rows: no history does not mean the record is new or untouched before that.
- "Statements hash" (manifest): a SHA-256 of the SQL statements that define the schema the running site expects. It is not computed from app.db: it only tells whether two bundles come from sites with the same schema definition.
- "Clean-schema check": run on app.db: exactly the tables of schema 1.0.0, nothing left of the old schema, no photo addresses stored as text outside photos.url. Tables unknown to the schema are removed from the copy first and listed as dropped.
- Freshness window: the sync changes a game's fields itself before the game starts and up to 48 hours after its start (Europe/Riga); later, or when the field was set by hand, a source's different value is only a proposal. A protocol changed by hand is not replaced by the sync even inside the window.
- A save by hand (the check on screen, then «Saglabāt») is a run with one connection and sends no letter; in sync_runs it looks like a whole run with one connection. The check itself writes nothing and is not logged.

${VOCABULARY_MARKDOWN}
`.trim();

export function renderMarkdown(manifest: Manifest): string {
  const lines: string[] = [];
  const add = (...text: string[]) => lines.push(...text);
  const cell = (value: unknown) => String(value ?? "").replaceAll("|", "\\|").replaceAll("\n", " ");
  const table = (header: string[], rows: unknown[][]) => {
    add(`| ${header.join(" | ")} |`, `|${header.map(() => "---").join("|")}|`);
    for (const row of rows) add(`| ${row.map(cell).join(" | ")} |`);
    add("");
  };

  add("# AFA Olaine diagnostics bundle", "",
    "Files in the bundle: `app.db` (masked copy of the database), `MANIFEST.md` (the description you are reading) and `manifest.json` (the same facts for programs).",
    "Personal data of children (names, birthdates) is in `app.db`: do not pass the bundle on.", "");
  add("## Export", "",
    `- Exported at: ${manifest.exportedAt}`,
    `- Build id: ${manifest.build.buildId ?? "not recorded"}; commit: ${manifest.build.commit ?? "not recorded (the build did not write build-info.json)"}${manifest.build.dirty ? " (built with uncommitted changes)" : ""}; built at: ${manifest.build.builtAt ?? "not recorded"}`,
    `- Installed npm copy of the database package (may differ from the schema built from source; compare the hash below): ${manifest.package.installedNpmCopy ? `${manifest.package.installedNpmCopy.name} ${manifest.package.installedNpmCopy.version}` : "not found"}`,
    `- Schema this site expects: version ${manifest.package.schemaVersionExpected}, statements hash ${manifest.package.schemaHash}`,
    `- Schema version in the copy (PRAGMA user_version): ${manifest.checks.userVersion}`, "");
  add("## Checks", "",
    `- PRAGMA integrity_check: ${manifest.checks.integrityCheck.join("; ")}`,
    `- Clean-schema check: ${manifest.checks.schemaProblems.length === 0 ? "clean" : manifest.checks.schemaProblems.join("; ")}`,
    `- Masking of the copy: ${manifest.checks.masking.join("; ")}`, "");
  add("## Tables", "");
  if (manifest.droppedUnknownTables.length > 0) {
    add(`**Dropped, unknown tables** (not in the schema; removed from the copy unread): ${manifest.droppedUnknownTables.join(", ")}`, "");
  }
  table(["Table", "Rows", "Meaning"], manifest.tables.map((entry) => [entry.name, entry.rows, entry.meaning]));

  add(`## Last ${RUNS_SHOWN} sync runs (newest first)`, "",
    "A whole-run row, then the connection rows read in it (grouped by row number; the rows hold no link).", "");
  const runLine = (run: { id: number; sourceId: number | null; status: string; startedAt: string | null; durationMs: number | null; added: number; autoChanged: number; proposals: number; errorText: unknown; emailStatus: unknown }) =>
    [run.id, run.sourceId ?? "(whole run)", run.status, run.startedAt, run.durationMs ?? "", run.added, run.autoChanged, run.proposals, run.errorText ?? "", run.emailStatus ?? ""];
  table(
    ["Row", "Connection", "Status", "Started (UTC)", "Duration ms", "Added", "Auto-changed", "Proposals", "Error text", "Email"],
    manifest.runs.flatMap((run) => [runLine(run), ...run.connections.map((connection) => runLine(connection))]),
  );

  add("## Open proposals by kind and connection", "");
  table(["Kind", "Connection", "Open"], manifest.openProposals.map((entry) => [entry.kind, entry.sourceId, entry.count]));

  add(`## Requests of the last ${manifest.requestLog.days} days, by connection`, "",
    "Refused addresses were never sent: counted apart from requests.", "");
  table(
    ["Connection", "Requests", "Outcomes", "Refused", "Median ms", "Longest ms", "Bytes"],
    manifest.requestLog.connections.map((entry) => [entry.sourceId ?? "(none)", entry.requests, JSON.stringify(entry.outcomes), entry.refused, entry.medianMs ?? "", entry.longestMs ?? "", entry.bytes]),
  );

  add("## Connections", "");
  table(
    ["Id", "Type", "Automatic", "Entry", "Championship", "Season", "Links (public source pages)"],
    manifest.connections.map((entry) => [entry.id, entry.type, entry.scheduled ? "yes" : "no", `${entry.entryName} (#${entry.entryId})`, `${entry.championshipName} (#${entry.championshipId})`, entry.seasonName, entry.links.map((link) => `${link.name}: ${link.url}`).join(" ; ")]),
  );

  add("## Games the admin deleted and the sync must not create again", "");
  table(["Id", "Source type", "Number there", "Label", "Deleted at"], manifest.ignoredGames.map((entry) => [entry.id, entry.sourceType, entry.externalId, entry.label, entry.createdAt]));

  add("## Environment variables (names only; never values)", "");
  table(["Name", "Kind", "State"], manifest.environment.map((entry) => [entry.name, entry.kind, entry.set ? "set" : "not set"]));

  add("## How to read", "", manifest.howToRead, "");
  add("## What this bundle cannot tell", "",
    "- What a source page contained and why a parser read it as it did: pages are not stored.",
    "- Decisions to do nothing leave no trace; they follow from the rules above (for example a shared game that waits because one connection was not read).",
    "- Which run wrote an audit_log row: only by time.",
    "- Error texts of runs are raw messages (error_text) and may name file paths or addresses of the host.",
    "- Errors of the writer that were only logged by the host process (the connection row holds a short fixed text).",
    "- The text of sent emails and the state of the page cache.", "");
  return lines.join("\n");
}
