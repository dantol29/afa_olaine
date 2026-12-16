// Builds the translation into one JavaScript file that bare Node 24 runs without any installed package: on the host
// there is no tsx and no dev dependency. Schema 1.0.0 is built in from the database package
// (scripts/translate/package-path.mjs), together with the SHA-256 of that file and the package's version or, for a
// checkout, its commit, which every report repeats.
//
//   node scripts/translate/build.mjs [--out <file>]     (npm run build:translate; default dist/translate-db.mjs)

import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

import { build } from "esbuild";

import { findSchemaPackage, PACKAGE_SPECIFIER } from "./package-path.mjs";

const projectRoot = fileURLToPath(new URL("../../", import.meta.url));
export const DEFAULT_OUTPUT = path.join(projectRoot, "dist", "translate-db.mjs");

function git(dir, args) {
  try {
    return execFileSync("git", args, { cwd: dir, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
  } catch {
    return null;
  }
}

/** Builds the bundle; returns where it went, where schema 1.0.0 came from and every module the bundle still imports. */
export async function buildTranslate({ outfile = DEFAULT_OUTPUT, env = process.env } = {}) {
  const schemaPackage = findSchemaPackage(env);
  const schemaFile = schemaPackage.resolve("schema-sql");
  // The installed package has no repository of its own: asking git there would name this site's commit.
  const checkout = existsSync(path.join(schemaPackage.dir, ".git"));
  const builtFrom = {
    version: JSON.parse(readFileSync(path.join(schemaPackage.dir, "package.json"), "utf8")).version,
    sha256: createHash("sha256").update(readFileSync(schemaFile)).digest("hex"),
    commit: checkout ? git(schemaPackage.dir, ["rev-parse", "--short", "HEAD"]) : null,
    dirty: checkout && git(schemaPackage.dir, ["status", "--porcelain", "--", "src"]) !== "",
  };
  const result = await build({
    entryPoints: [path.join(projectRoot, "scripts", "translate", "cli.mjs")],
    outfile,
    bundle: true,
    platform: "node",
    format: "esm",
    target: "node24",
    metafile: true,
    logLevel: "silent",
    define: { "process.env.OLAINE_SCHEMA_SOURCE": JSON.stringify(JSON.stringify(builtFrom)) },
    plugins: [{
      name: "schema-1.0.0",
      setup(bundler) {
        bundler.onResolve({ filter: /^@olaine\/database-1\.0\.0\// }, (args) => ({
          path: schemaPackage.resolve(args.path.slice(PACKAGE_SPECIFIER.length)),
        }));
      },
    }],
  });
  const externals = Object.values(result.metafile.outputs).flatMap((output) => output.imports.map((entry) => entry.path));
  const notBuiltIn = externals.filter((name) => !name.startsWith("node:"));
  if (notBuiltIn.length > 0) throw new Error(`The bundle still imports packages, which the host does not have: ${notBuiltIn.join(", ")}`);
  return { outfile, builtFrom, externals: [...new Set(externals)].sort() };
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  const index = process.argv.indexOf("--out");
  const { outfile, builtFrom } = await buildTranslate(index === -1 ? {} : { outfile: path.resolve(process.argv[index + 1]) });
  console.log(`Built ${outfile} with schema 1.0.0 from olaine-database ${builtFrom.commit ?? builtFrom.version}`
    + `${builtFrom.dirty ? " with uncommitted changes" : ""}, schema statements ${builtFrom.sha256.slice(0, 12)}…`);
}
