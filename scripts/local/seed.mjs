// The second step of `npm run local:setup`, after scripts/db-migrate.mjs has created schema 1.0.0: fills a new local
// database with the invented club data the tests use (test/dataset.ts). Every name, address and number there is made
// up, and the club contacts use reserved example domains, so no notification ever addresses a real mailbox.
// Does nothing when the database already has a sport, so reruns keep your data. One transaction: a failure leaves the
// database empty, and the next run fills it.
//
// Runs under tsx (a development dependency): the dataset is TypeScript. Never used on the host.
import path from "node:path";
import { pathToFileURL } from "node:url";

import { createDatabase } from "@olaine/database/client";
import { sports } from "@olaine/database/schema";

import { insertDataset } from "../../test/dataset";

/** Fills an empty schema 1.0.0 database; returns false, changing nothing, when it already has data. */
export async function seedDatabase(database) {
  return database.transaction(async (transaction) => {
    const [existing] = await transaction.select({ id: sports.id }).from(sports).limit(1);
    if (existing) return false;
    await insertDataset(transaction);
    return true;
  });
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  const seeded = await seedDatabase(createDatabase());
  console.log(seeded
    ? "Seeded the invented club data (test/dataset.ts)."
    : "The local database already has data; seed skipped, nothing was changed.");
}
