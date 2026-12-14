import type { Client } from "@libsql/client";

// Masking of the diagnostics copy. This module and snapshot.ts write only to the temporary COPY of the database
// (opened by its own client on a file in a private temporary folder), never to the site's database; the scanner of
// database writes (src/lib/write/write-scanner.test.ts) lists them as the two exceptions. Everything else the copy
// holds is kept: the club's data, names and birthdates of players, the journal (the file is for the owner only).

/** The statements, in order; the last one rewrites the file so the removed values do not stay in free pages. */
export const MASKING_STATEMENTS: readonly string[] = [
  // Login attempt counters: keys hold addresses of visitors.
  "DELETE FROM admin_login_limits",
  // Who signs in: names, addresses and password hashes. The rows stay, the journal points to them by number. First to
  // a stand-in longer than any real login, so a person whose login is "user-<number of another>" does not collide.
  "UPDATE admin_users SET login = 'masked.' || id || '.' || replace(hex(zeroblob(40)), '0', 'x')",
  "UPDATE admin_users SET login = 'user-' || id, display_name = 'Lietotājs ' || id, email = NULL, password_hash = ''",
  // The club's contact address.
  "UPDATE site_settings SET email = ''",
  // An answer of the mail server can quote an address.
  "UPDATE sync_runs SET email_error = NULL",
  // Settings are saved through the write layer, so the address is also in the "was / became" of the journal rows.
  // A journal text that is not valid JSON cannot be edited safely: it is dropped.
  `UPDATE audit_log SET
     before_json = CASE WHEN before_json IS NULL THEN NULL WHEN json_valid(before_json) THEN json_remove(before_json, '$.email') END,
     after_json = CASE WHEN after_json IS NULL THEN NULL WHEN json_valid(after_json) THEN json_remove(after_json, '$.email') END
   WHERE table_name = 'site_settings'`,
  // The rewritten file must not need a -wal file beside it.
  "PRAGMA journal_mode = DELETE",
  "VACUUM",
];

export async function maskCopy(copy: Client): Promise<void> {
  for (const statement of MASKING_STATEMENTS) await copy.execute(statement);
}

/**
 * Drops every table the schema does not list (left by an old version or made by hand): their content was never
 * reviewed for personal data or secrets, so it does not leave the server. Returns their names for the manifest.
 */
export async function dropUnknownTables(copy: Client, knownTables: readonly string[]): Promise<string[]> {
  const found = await copy.execute("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name");
  const unknown = found.rows.map((row) => String(row.name)).filter((name) => !knownTables.includes(name));
  for (const name of unknown) await copy.execute(`DROP TABLE "${name.replaceAll('"', '""')}"`);
  return unknown;
}
