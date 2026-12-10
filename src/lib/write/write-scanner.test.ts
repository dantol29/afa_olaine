import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, test } from "node:test";

// "Nothing bypasses the audit log", checked on the source text: a database write anywhere in src/ outside the two
// write modules is an offender. The behavioural side (what the modules log) is in audit-write.test.ts.
//
// Strict since every site write moved onto the write layer: any file outside the two modules that writes to the
// database fails the suite. KNOWN_OFFENDERS stays empty; it exists so a future temporary exception is visible here.
const STRICT_SCAN = true;

const SOURCE_ROOT = path.join(process.cwd(), "src");
const ALLOWED_WRITERS = ["lib/write/audit-write.ts", "lib/write/service-write.ts"];
// Not writers of the site's database: they write only to the temporary COPY made for the diagnostics bundle (own
// client, private temporary folder): the masking of the copy, and the VACUUM INTO that makes it.
const COPY_ONLY_WRITERS = ["lib/diagnostics/mask.ts", "lib/diagnostics/snapshot.ts"];

const KNOWN_OFFENDERS: string[] = [];

// Receivers that hold a drizzle database or transaction in this code base.
const DATABASE = String.raw`\b(?:db|tx|trx|database|transaction|client)`;
const WRITE_PATTERNS: { name: string; pattern: RegExp }[] = [
  { name: "drizzle write", pattern: new RegExp(String.raw`${DATABASE}\s*\.\s*(?:insert|update|delete)\s*\(`) },
  { name: "raw statement", pattern: new RegExp(String.raw`${DATABASE}\s*\.\s*(?:run|batch|executeMultiple)\s*\(`) },
  {
    name: "mutating SQL",
    pattern: /\b(?:INSERT\s+(?:OR\s+\w+\s+)?INTO|REPLACE\s+INTO|UPDATE\s+["`\w]+\s+SET|DELETE\s+FROM|(?:CREATE|DROP|ALTER)\s+(?:TABLE|INDEX|TRIGGER|VIEW))\b/i,
  },
];

// Writing as another actor (`writer.as({...})`) or recording a value as set by the actor (`recordSet`) is how an
// answered proposal writes as the admin and the connection's sync in one transaction. Anywhere else it would let code
// sign its writes with someone else's name, so only the answers module may use them. A drizzle `.as("alias")` takes a
// string and is not matched.
const ACTOR_SWITCHERS = ["lib/sync/proposals/answer.ts"];
const ACTOR_PATTERN = /\.\s*(?:as\s*\(\s*\{|recordSet\s*\()/;

/** Comments are prose and may name a write; `//` right after ':' (a URL in a string) is kept. */
function stripComments(source: string): string {
  return source.replace(/\/\*[\s\S]*?\*\//g, " ").replace(/(^|[^:\\])\/\/.*$/gm, "$1");
}

type Finding = { file: string; line: number; kind: string };

/** Writes found in one file; `file` is relative to src/ with '/' separators. */
function scanSource(file: string, source: string): Finding[] {
  if (ALLOWED_WRITERS.includes(file) || COPY_ONLY_WRITERS.includes(file)) return [];
  const code = stripComments(source);
  const findings: Finding[] = [];
  const patterns = ACTOR_SWITCHERS.includes(file) ? WRITE_PATTERNS : [...WRITE_PATTERNS, { name: "actor switch", pattern: ACTOR_PATTERN }];
  for (const { name, pattern } of patterns) {
    for (const match of code.matchAll(new RegExp(pattern.source, `${pattern.flags}g`))) {
      findings.push({ file, line: code.slice(0, match.index).split("\n").length, kind: name });
    }
  }
  return findings;
}

/** Every .ts/.tsx file under root except tests: tests set up their data directly. */
function scanDirectory(root: string): Finding[] {
  return readdirSync(root, { withFileTypes: true, recursive: true })
    .filter((entry) => entry.isFile() && /\.tsx?$/.test(entry.name) && !/\.test\.tsx?$/.test(entry.name))
    .flatMap((entry) => {
      const file = path.join(entry.parentPath, entry.name);
      return scanSource(path.relative(root, file).split(path.sep).join("/"), readFileSync(file, "utf8"));
    });
}

const PLANTED_WRITE = [
  `import { db } from "@/db/client";`,
  `// db.insert(players) in a comment is not a write`,
  `export async function sneak(id: number) {`,
  `  seen.delete(id);`,
  `  await db`,
  `    .update(players).set({ name: "X" }).where(eq(players.id, id));`,
  "  await tx.run(sql`delete from games where id = ${id}`);",
  `}`,
].join("\n");

describe("write scanner", () => {
  test("catches a planted write outside the write modules and allows the same text inside them", () => {
    const root = mkdtempSync(path.join(tmpdir(), "write-scan-"));
    try {
      for (const file of ["lib/planted.ts", ...ALLOWED_WRITERS, "lib/planted.test.ts"]) {
        mkdirSync(path.join(root, path.dirname(file)), { recursive: true });
        writeFileSync(path.join(root, file), PLANTED_WRITE);
      }
      assert.deepEqual(scanDirectory(root), [
        { file: "lib/planted.ts", line: 5, kind: "drizzle write" },
        { file: "lib/planted.ts", line: 7, kind: "raw statement" },
        { file: "lib/planted.ts", line: 7, kind: "mutating SQL" },
      ]);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  test("catches raw schema changes and keeps URLs and reads", () => {
    const kinds = (source: string) => scanSource("lib/x.ts", source).map((finding) => finding.kind);
    assert.deepEqual(kinds("db.run(sql`CREATE TABLE IF NOT EXISTS t (k TEXT)`)"), ["raw statement", "mutating SQL"]);
    assert.deepEqual(kinds("const q = `INSERT OR REPLACE INTO t VALUES (1)`;"), ["mutating SQL"]);
    assert.deepEqual(kinds(`const url = "https://example.com"; await db.select().from(games);`), []);
  });

  test("writing as another actor is allowed only in the answers module", () => {
    const source = [`const admin = writer.as({ actor: "admin" });`, `await writer.recordSet(games, { id }, ["startTime"]);`, "const total = sql`count(*)`.as(\"total\");"].join("\n");
    assert.deepEqual(scanSource("lib/sync/apply.ts", source).map((finding) => [finding.line, finding.kind]), [[1, "actor switch"], [2, "actor switch"]]);
    assert.deepEqual(scanSource(ACTOR_SWITCHERS[0], source), []);
  });

  test(`no database write outside ${ALLOWED_WRITERS.join(" and ")}${STRICT_SCAN ? "" : " beyond the known baseline"}`, () => {
    const findings = scanDirectory(SOURCE_ROOT);
    const offenders = [...new Set(findings.map((finding) => finding.file))].sort();
    if (STRICT_SCAN) {
      assert.deepEqual(findings, []);
      return;
    }
    const fixed = KNOWN_OFFENDERS.filter((file) => !offenders.includes(file));
    if (fixed.length > 0) console.log(`write scanner: no longer writing directly, remove from KNOWN_OFFENDERS: ${fixed.join(", ")}`);
    console.log(`write scanner baseline (${offenders.length} files still writing directly):\n${findings
      .map((finding) => `  ${finding.file}:${finding.line} ${finding.kind}`).join("\n")}`);
    assert.deepEqual(offenders.filter((file) => !KNOWN_OFFENDERS.includes(file)), [], "new direct database writes");
  });
});
