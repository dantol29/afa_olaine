// Loaded with `node --import` before any test file, so the environment below is in place before app modules read it.
// Only node: built-ins and scripts/translate/package-path.mjs (itself only node: built-ins) are imported here; none of them
// reads the app's environment variables.
import { mkdtempSync, rmSync } from "node:fs";
import * as nodeModule from "node:module";
import { tmpdir } from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";

import { findSchemaPackage, PACKAGE_SPECIFIER } from "../scripts/translate/package-path.mjs";

type ResolveContext = { conditions: string[] };
type ResolveHook = (
  specifier: string,
  context: ResolveContext,
  nextResolve: (specifier: string, context: ResolveContext) => unknown,
) => unknown;
// The installed @types/node (v20) does not declare registerHooks yet; Node 24, which the project runs on, has it.
const { registerHooks } = nodeModule as unknown as { registerHooks: (hooks: { resolve: ResolveHook }) => void };

// Server modules start with `import "server-only"`, which throws unless resolved with the react-server condition, as
// Next does for server code. Running all of Node with --conditions=react-server is not an option: next/navigation
// (imported by src/lib/auth.ts) then loads the server React build and fails. So only this one package gets it.
// The site runs on schema 1.0.0 from the olaine-database checkout until its package is published (scripts/translate/
// package-path.mjs). Its peer dependencies (drizzle-orm, @libsql/client) must be the site's own copies, as they would be
// for an installed package: a second drizzle would not recognise the site's tables and conditions.
const schemaPackage = findSchemaPackage();
const packageUrl = pathToFileURL(schemaPackage.dir + path.sep).href;
const siteUrl = pathToFileURL(path.resolve(path.dirname(new URL(import.meta.url).pathname), "..") + path.sep).href;
const SITE_PACKAGE = "@olaine/database/";
const isBare = (specifier: string) => !/^(\.|\/|node:|file:|data:)/.test(specifier);

type ParentContext = ResolveContext & { parentURL?: string };

registerHooks({
  resolve(specifier, context, nextResolve) {
    // Schema 1.0.0 for the translation comes from the olaine-database checkout, as in its bundle (scripts/translate).
    if (specifier.startsWith(PACKAGE_SPECIFIER)) {
      return nextResolve(pathToFileURL(schemaPackage.resolve(specifier.slice(PACKAGE_SPECIFIER.length))).href, context);
    }
    if (specifier.startsWith(SITE_PACKAGE)) {
      const file = schemaPackage.resolveExport(specifier.slice(SITE_PACKAGE.length));
      if (!file) throw new Error(`${specifier} is not exported by the olaine-database package at ${schemaPackage.dir}.`);
      return nextResolve(pathToFileURL(file).href, context);
    }
    const parent = (context as ParentContext).parentURL;
    if (parent?.startsWith(packageUrl) && isBare(specifier) && specifier !== "server-only") {
      return nextResolve(specifier, { ...context, parentURL: siteUrl } as ResolveContext);
    }
    if (specifier !== "server-only") return nextResolve(specifier, context);
    return nextResolve(specifier, { ...context, conditions: [...context.conditions, "react-server"] });
  },
});

// Refuse instead of silently overriding: a remote URL in the shell usually means production credentials were exported.
for (const [name, value] of Object.entries(process.env)) {
  if (/DATABASE_URL|DB_URL/i.test(name) && value && !value.startsWith("file:")) {
    throw new Error(`Tests refuse to run: ${name} is not a file: URL. Unset it and run npm test again.`);
  }
}

// Always the in-memory database, even if a local file URL was exported: tests must never write to a real database.
process.env.TURSO_DATABASE_URL = "file::memory:";
process.env.TURSO_AUTH_TOKEN = "";
process.env.SESSION_SECRET = "test-session-secret";
process.env.ADMIN_PASSWORD = "test-admin-password";
process.env.CRON_SECRET = "test-cron-secret";
process.env.SITE_URL = "http://localhost:3000";

// Uploads go one level down so tests can also place files just outside the uploads folder; all of it is removed on exit.
const scratchDir = mkdtempSync(path.join(tmpdir(), "afa-test-"));
process.env.UPLOADS_DIR = path.join(scratchDir, "uploads");
process.on("exit", () => rmSync(scratchDir, { recursive: true, force: true }));
