// Schema 1.0.0 comes from the olaine-database package itself, not from the site's dependency (still 0.1.5 until the
// site switches over): "@olaine/database-1.0.0/schema-sql" resolves to src/schema-sql.mjs of a checkout of the
// package, by default ../olaine-database next to this project (OLAINE_DATABASE_DIR overrides it). The bundle
// (scripts/translate/build.mjs) builds that file in and records where it came from; tests resolve it through the hook in
// test/setup.ts. See scripts/translate/package-path.mjs.

import { SCHEMA_STATEMENTS, SCHEMA_VERSION } from "@olaine/database-1.0.0/schema-sql";

/** The package checkout the bundle was built from ({ sha256, commit, dirty }), or null outside a bundle. */
const BUILT_FROM = process.env.OLAINE_SCHEMA_SOURCE ? JSON.parse(process.env.OLAINE_SCHEMA_SOURCE) : null;

/** What the reports record about the schema the translation creates. */
export function describeSchema() {
  return { version: SCHEMA_VERSION, statements: SCHEMA_STATEMENTS.length, builtFrom: BUILT_FROM };
}
