// Where schema 1.0.0 comes from for the tests and the translation bundle: the installed, pinned package
// (node_modules/@olaine/database), the same code the site runs on. While the package itself is being changed, set
// OLAINE_DATABASE_DIR to a checkout of the olaine-database repository (for example ../olaine-database) to use it instead.
// Used only when building the bundle and in tests; the bundle itself needs no package at run time.

import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

export const PACKAGE_SPECIFIER = "@olaine/database-1.0.0/";
const PACKAGE_NAME = "@dantol29/database";
const projectRoot = fileURLToPath(new URL("../../", import.meta.url));

/** The package folder and its schema file; throws with what to do when the checkout is missing or another package. */
export function findSchemaPackage(env = process.env) {
  const dir = path.resolve(projectRoot, env.OLAINE_DATABASE_DIR || path.join("node_modules", "@olaine", "database"));
  const manifest = path.join(dir, "package.json");
  const name = existsSync(manifest) ? JSON.parse(readFileSync(manifest, "utf8")).name : null;
  if (name !== PACKAGE_NAME) {
    throw new Error(`Schema 1.0.0 is read from the package ${PACKAGE_NAME} at ${dir}, but `
      + `${name ? `that folder holds ${name}` : "there is none"}. Run npm install, or check OLAINE_DATABASE_DIR.`);
  }
  const exports = JSON.parse(readFileSync(manifest, "utf8")).exports ?? {};
  return {
    dir,
    // The translation creates schema 1.0.0: a later package keeps its statements frozen under `<name>-1.0.0`, and the
    // site's ordinary migration brings the translated database up to date afterwards.
    resolve: (subpath) => path.join(dir, exports[`./${subpath}-1.0.0`] ?? path.join("src", `${subpath}.mjs`)),
    /** A file the package exports as `@olaine/database/<subpath>`; null when it exports no such path. */
    resolveExport: (subpath) => (exports[`./${subpath}`] ? path.join(dir, exports[`./${subpath}`]) : null),
  };
}
