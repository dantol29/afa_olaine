// Writes a computed translation (plan.mjs) into the database the caller holds open in one transaction (technical plan
// 4.1а): the old tables are renamed and their indexes dropped, schema 1.0.0 is created from the package's own list of
// statements, the rows are inserted, the old tables dropped, the counters of tables that keep their numbers restored,
// and every reference checked. The caller reconciles, sets the version mark and commits — or rolls everything back.
//
// Every table is recreated, even those whose shape did not change: ALTER TABLE … RENAME rewrites references in other
// tables (SQLite 3.26+), so a table left in place would point at old_* afterwards.

import { SCHEMA_STATEMENTS } from "@olaine/database-1.0.0/schema-sql";

import { KEPT_NUMBERS } from "./plan.mjs";

const OLD_PREFIX = "old_";

export class WriteFailed extends Error {}

/** Opens the write transaction: foreign keys must be off before BEGIN, inside a transaction the pragma does nothing. */
export function beginTranslation(handle) {
  handle.exec("PRAGMA foreign_keys = OFF");
  handle.exec("BEGIN IMMEDIATE");
}

/** Rolls back whatever was written and turns foreign keys back on. Safe to call when nothing was started. */
export function abandonTranslation(handle) {
  if (handle.isTransaction) handle.exec("ROLLBACK");
  handle.exec("PRAGMA foreign_keys = ON");
}

/** Sets the version mark as the last statement and commits. */
export function commitTranslation(handle, version) {
  handle.exec(`PRAGMA user_version = ${Number(version)}`);
  handle.exec("COMMIT");
  handle.exec("PRAGMA foreign_keys = ON");
}

function insertRows(handle, table, rows) {
  const columns = handle.prepare(`PRAGMA table_info("${table}")`).all().map((column) => column.name);
  if (columns.length === 0) throw new WriteFailed(`Schema 1.0.0 has no table ${table}.`);
  const statement = handle.prepare(`INSERT INTO "${table}" (${columns.map((column) => `"${column}"`).join(", ")}) VALUES (${columns.map(() => "?").join(", ")})`);
  for (const row of rows) {
    const unknown = Object.keys(row).filter((key) => !columns.includes(key));
    if (unknown.length > 0) throw new WriteFailed(`${table}: no column(s) ${unknown.join(", ")} in schema 1.0.0.`);
    // A value the plan did not set is an error, not a default: node:sqlite refuses to bind undefined.
    statement.run(...columns.map((column) => row[column]));
  }
}

/**
 * Replaces the old schema with schema 1.0.0 holding `plan.rows`, inside the caller's transaction. `hooks.afterInsert`
 * (tests only) runs after each table is filled. Throws on any failure; the caller rolls back.
 */
export function applyTranslation(handle, plan, { hooks = {} } = {}) {
  const all = (sql, ...values) => handle.prepare(sql).all(...values);
  const oldTables = all("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite\\_%' ESCAPE '\\' ORDER BY name").map((row) => row.name);
  for (const { name } of all("SELECT name FROM sqlite_master WHERE type IN ('index', 'trigger', 'view') AND sql IS NOT NULL ORDER BY name")) {
    const type = all("SELECT type FROM sqlite_master WHERE name = ?", name)[0].type;
    handle.exec(`DROP ${type.toUpperCase()} "${name}"`);
  }
  for (const name of oldTables) handle.exec(`ALTER TABLE "${name}" RENAME TO "${OLD_PREFIX}${name}"`);

  for (const statement of SCHEMA_STATEMENTS) handle.exec(statement);
  for (const [table, rows] of Object.entries(plan.rows)) {
    insertRows(handle, table, rows);
    hooks.afterInsert?.(table, handle);
  }
  for (const name of oldTables) handle.exec(`DROP TABLE "${OLD_PREFIX}${name}"`);

  // sqlite_sequence has no key on name: update the row, insert it only when there is none (an empty table never had one).
  for (const table of KEPT_NUMBERS) {
    const counter = plan.counters[table];
    const updated = handle.prepare("UPDATE sqlite_sequence SET seq = ? WHERE name = ?").run(counter, table).changes;
    if (updated === 0 && counter > 0) handle.prepare("INSERT INTO sqlite_sequence (name, seq) VALUES (?, ?)").run(table, counter);
  }

  const broken = all("PRAGMA foreign_key_check");
  if (broken.length > 0) {
    throw new WriteFailed(`Broken references after the translation: ${broken.slice(0, 10).map((row) => `${row.table} row ${row.rowid} → ${row.parent}`).join("; ")}.`);
  }
}
