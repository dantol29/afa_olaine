// Read-only count on a copy of a site's database: records over the save limits, Viola hosts, and the test site's
// address in every text column (see stored-record-counts.ts). Prints numbers and record numbers only.
// Run: npx tsx scripts/local/count-records.ts --db <copy of app.db> --test-host <host of the test site>
import { existsSync } from "node:fs";

import { countStoredRecords, formatCounts, openReadOnly } from "./stored-record-counts";

function option(name: string): string | undefined {
  const index = process.argv.indexOf(name);
  return index === -1 ? undefined : process.argv[index + 1];
}

const file = option("--db");
const testHost = option("--test-host");
if (!file || !existsSync(file) || !testHost) {
  console.error("Usage: npx tsx scripts/local/count-records.ts --db <copy of app.db> --test-host <host of the test site>");
  process.exit(1);
}

const database = openReadOnly(file);
try {
  console.log(formatCounts(countStoredRecords(database, { testHost })));
} finally {
  database.close();
}
