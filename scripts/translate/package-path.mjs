// Where the translation takes schema 1.0.0 from while the site still depends on package 0.1.5: a checkout of the
// olaine-database repository, ../olaine-database next to this project unless OLAINE_DATABASE_DIR names another folder.
// Used only when building the bundle and in tests; the bundle itself needs no package at run time.

import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

export const PACKAGE_SPECIFIER = "@olaine/database-1.0.0/";
const PACKAGE_NAME = "@dantol29/database";
const projectRoot = fileURLToPath(new URL("../../", import.meta.url));

/** The package folder and its schema file; throws with what to do when the checkout is missing or another package. */
export function findSchemaPackage(env = process.env) {
  const dir = path.resolve(projectRoot, env.OLAINE_DATABASE_DIR || path.join("..", "olaine-database"));
  const manifest = path.join(dir, "package.json");
  const name = existsSync(manifest) ? JSON.parse(readFileSync(manifest, "utf8")).name : null;
  if (name !== PACKAGE_NAME) {
    throw new Error(`Schema 1.0.0 is read from a checkout of olaine-database (branch db_1_0_0) at ${dir}, but `
      + `${name ? `that folder holds ${name}` : "there is none"}. Clone it there or set OLAINE_DATABASE_DIR.`);
  }
  return { dir, resolve: (subpath) => path.join(dir, "src", `${subpath}.mjs`) };
}
