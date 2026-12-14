// Schema 1.0.0 comes from the database package: "@olaine/database-1.0.0/schema-sql" resolves to its
// src/schema-sql.mjs. The bundle (scripts/translate/build.mjs) builds that file in and records where it came from;
// tests resolve it through the hook in test/setup.ts. See scripts/translate/package-path.mjs.

import { SCHEMA_STATEMENTS, SCHEMA_VERSION } from "@olaine/database-1.0.0/schema-sql";

/** The package the bundle was built from ({ version, sha256, commit, dirty }), or null outside a bundle. */
const BUILT_FROM = process.env.OLAINE_SCHEMA_SOURCE ? JSON.parse(process.env.OLAINE_SCHEMA_SOURCE) : null;

/** What the reports record about the schema the translation creates. */
export function describeSchema() {
  return { version: SCHEMA_VERSION, statements: SCHEMA_STATEMENTS.length, builtFrom: BUILT_FROM };
}
