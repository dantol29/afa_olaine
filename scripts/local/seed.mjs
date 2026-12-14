// The second step of `npm run local:setup`, after scripts/db-migrate.mjs has created schema 1.0.0: fills a new local
// database with the invented club data the tests use (test/dataset.ts). Every name, address and number there is made
// up, and the club contacts use reserved example domains, so no notification ever addresses a real mailbox.
// Does nothing when the database already has a sport, so reruns keep your data. One transaction: a failure leaves the
// database empty, and the next run fills it.
//
// A database it has just filled also gets the local owner of the admin: login and password LOCAL_ADMIN_LOGIN /
// LOCAL_ADMIN_PASSWORD (made up; scripts/local/env.local.example). A database that already had data gets none.
//
// Runs under tsx (a development dependency): the dataset is TypeScript. Never used on the host.
import { readFileSync } from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { parseEnv } from "node:util";

import { createDatabase } from "@olaine/database/client";
import { adminUsers, sports } from "@olaine/database/schema";
import { eq, or } from "drizzle-orm";

import { hashPassword, isValidLogin, normalizeLogin, passwordProblem } from "../../src/lib/admin-credentials.mjs";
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

/** The login and password of the local owner; an .env.local made before they existed gets the example's values. */
export function localOwnerSettings(env = process.env) {
  const example = parseEnv(readFileSync(path.join(import.meta.dirname, "env.local.example"), "utf8"));
  return {
    login: normalizeLogin(env.LOCAL_ADMIN_LOGIN || example.LOCAL_ADMIN_LOGIN),
    password: env.LOCAL_ADMIN_PASSWORD || example.LOCAL_ADMIN_PASSWORD,
  };
}

function ownerProblem({ login, password }) {
  const problem = isValidLogin(login) ? passwordProblem(password, login) : `"${login}" is not a valid login.`;
  return problem && `The local owner was not added (LOCAL_ADMIN_LOGIN / LOCAL_ADMIN_PASSWORD): ${problem}`;
}

/** Adds the owner unless there is one (or that login is taken); returns whether it did. */
export async function ensureLocalOwner(database, { login, password }) {
  const taken = () => database.select({ id: adminUsers.id }).from(adminUsers).where(or(eq(adminUsers.role, "owner"), eq(adminUsers.login, login))).limit(1);
  if ((await taken()).length > 0) return false;
  const problem = ownerProblem({ login, password });
  if (problem) throw new Error(problem);
  await database.insert(adminUsers).values({
    login, displayName: "Vietējais īpašnieks", passwordHash: await hashPassword(password), role: "owner", mustChangePassword: false, createdAt: Date.now(),
  });
  return true;
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  // Checked before anything is written: on a rerun the database is no longer new, and the owner would not be added.
  const owner = localOwnerSettings();
  const problem = ownerProblem(owner);
  if (problem) throw new Error(problem);
  const database = createDatabase();
  const seeded = await seedDatabase(database);
  console.log(seeded
    ? "Seeded the invented club data (test/dataset.ts)."
    : "The local database already has data; seed skipped, nothing was changed.");
  // The example's password is public: it only ever goes into a database this run has just filled with invented data.
  if (seeded) {
    if (await ensureLocalOwner(database, owner)) {
      console.log(`Added the local owner "${owner.login}" (password: LOCAL_ADMIN_PASSWORD in .env.local or scripts/local/env.local.example).`);
    }
  }
}
