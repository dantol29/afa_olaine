import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, test } from "node:test";

// "Nothing bypasses the audit log", checked on the source text: a database write anywhere in src/ outside the two
// write modules is an offender. The behavioural side (what the modules log) is in audit-write.test.ts.
//
// STRICT_SCAN is off while the old admin actions, the sync and the background routes still write directly; they
// move onto the write layer task by task, and the last of them turns it on (then every offender fails). Until then
// the scan is a ratchet: a file not in KNOWN_OFFENDERS fails, so no new direct write can appear, and the list
// below is the visible baseline of what is left.
const STRICT_SCAN = false;

const SOURCE_ROOT = path.join(process.cwd(), "src");
const ALLOWED_WRITERS = ["lib/write/audit-write.ts", "lib/write/service-write.ts"];

const KNOWN_OFFENDERS = [
  "app/admin/(protected)/club-pages/actions.ts",
  "app/admin/(protected)/events/actions.ts",
  "app/admin/(protected)/jaunumi/actions.ts",
  "app/admin/(protected)/partners/actions.ts",
  "app/admin/(protected)/site-settings/actions.ts",
  "lib/club-logos.ts",
  "lib/league-sync.ts",
  "lib/site-settings.ts",
];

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

/** Comments are prose and may name a write; `//` right after ':' (a URL in a string) is kept. */
function stripComments(source: string): string {
  return source.replace(/\/\*[\s\S]*?\*\//g, " ").replace(/(^|[^:\\])\/\/.*$/gm, "$1");
}

type Finding = { file: string; line: number; kind: string };

/** Writes found in one file; `file` is relative to src/ with '/' separators. */
function scanSource(file: string, source: string): Finding[] {
  if (ALLOWED_WRITERS.includes(file)) return [];
  const code = stripComments(source);
  const findings: Finding[] = [];
  for (const { name, pattern } of WRITE_PATTERNS) {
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
