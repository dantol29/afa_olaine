import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, statfsSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { createClient } from "@libsql/client";

import { EXPECTED_TABLES } from "@olaine/database/schema-checks";

import { buildManifest, renderMarkdown } from "@/lib/diagnostics/manifest";
import { dropUnknownTables, maskCopy } from "@/lib/diagnostics/mask";
import { snapshotDatabase, type SnapshotSource } from "@/lib/diagnostics/snapshot";
import { buildZip } from "@/lib/diagnostics/zip";

// The export itself: a masked copy of the database, its manifest and a zip of both. The copy lives only in a private
// folder of the operating system's temporary directory and is removed in `finally`, whatever happens.
//
// Deviation from the design: temporary files go to the OS temporary directory, not to a `.diagnostika` folder next to
// the database, so the free-space check looks at that directory, not at the database's disk. The bundle is built in
// memory and sent as one body (the database is limited to MAX_DATABASE_BYTES), not streamed from a file.

const BYTES_PER_MB = 1024 * 1024;
/** The snapshot, the masked copy (rewritten by VACUUM) and the zip are alive together. */
export const DISK_COPIES = 3;
export const DISK_RESERVE_BYTES = 50 * BYTES_PER_MB;
export const TEMP_FOLDER_PREFIX = "afa-diagnostika-";
/** A folder this old is left by a process that died before its cleanup. */
const STALE_AFTER_MS = 60 * 60 * 1000;
export const BUNDLE_FILES = ["app.db", "MANIFEST.md", "manifest.json"] as const;
/** A larger database is not exported: the bundle is built in memory (and a read over 2 GiB would fail anyway). */
export const MAX_DATABASE_BYTES = 200 * BYTES_PER_MB;

export type RefusalStatus = 400 | 409 | 413 | 507;

/** A refusal with its HTTP status and a message in Latvian for the admin. */
export class DiagnosticsRefusal extends Error {
  constructor(readonly status: RefusalStatus, message: string) {
    super(message);
    this.name = "DiagnosticsRefusal";
  }
}

export const REFUSAL_TEXTS = {
  notFile: "Datubāzes kopiju var izveidot tikai tad, ja datubāze ir fails šajā serverī.",
  running: "Kopijas izveide jau notiek. Mēģiniet pēc brīža.",
  noSpace: "Serverī nepietiek vietas.",
  tooLarge: "Datubāze ir pārāk liela kopijas izveidei pārlūkā (vairāk nekā 200 MB). Kopiju jāņem no servera failiem.",
  publicFolder: "Pagaidu mape atrodas publiskajā mapē: kopija netiek veidota.",
} as const;

/** The file of a `file:` database address; null for any other (a remote database, or memory). */
export function databaseFilePath(url: string | undefined): string | null {
  if (!url?.startsWith("file:")) return null;
  const rest = url.slice("file:".length);
  if (rest === "" || rest.startsWith(":memory:") || rest === ":memory:") return null;
  return rest.startsWith("//") ? fileURLToPath(url) : path.resolve(rest);
}

/** The real path of a path that may not exist yet: its nearest existing parent is resolved (symlinks), the rest appended. */
function realPathOf(target: string): string {
  let existing = path.resolve(target);
  const rest: string[] = [];
  while (!existsSync(existing) && path.dirname(existing) !== existing) {
    rest.unshift(path.basename(existing));
    existing = path.dirname(existing);
  }
  return path.join(realpathSync(existing), ...rest);
}

/** Whether `target` is `folder` or inside it, by real paths: a link into a public folder does not hide it. */
export function isInside(target: string, folder: string): boolean {
  const relative = path.relative(realPathOf(folder), realPathOf(target));
  return relative === "" || (!relative.startsWith("..") && !path.isAbsolute(relative));
}

export type FreeSpace = (folder: string) => number;

const freeBytes: FreeSpace = (folder) => {
  const stats = statfsSync(folder);
  return stats.bavail * stats.bsize;
};

export type ExportOptions = {
  database: SnapshotSource;
  /** TURSO_DATABASE_URL. */
  databaseUrl: string | undefined;
  /** Folders the temporary files must never be in: the site's public folder and the uploads. */
  forbiddenFolders: readonly string[];
  now?: () => number;
  tempRoot?: string;
  freeSpace?: FreeSpace;
  buildRoot?: string;
  env?: Record<string, string | undefined>;
};

export type DiagnosticsBundle = { fileName: string; zip: Buffer };

let exporting = false;

/** `afa-diagnostika-20261210T101500Z.zip`. */
export function bundleFileName(now: number): string {
  return `afa-diagnostika-${new Date(now).toISOString().replaceAll(/[-:]/g, "").replace(/\.\d+/, "")}.zip`;
}

/** Removes folders of earlier exports that were never cleaned up (the process died). */
function removeStaleFolders(root: string, now: number) {
  for (const entry of readdirSync(root, { withFileTypes: true })) {
    if (!entry.isDirectory() || !entry.name.startsWith(TEMP_FOLDER_PREFIX)) continue;
    const folder = path.join(root, entry.name);
    // Another user's folder (EACCES) or one that vanished meanwhile must not stop this export.
    try {
      if (now - statSync(folder).mtimeMs > STALE_AFTER_MS) rmSync(folder, { recursive: true, force: true });
    } catch { /* left for its owner */ }
  }
}

export async function createDiagnosticsBundle(options: ExportOptions): Promise<DiagnosticsBundle> {
  const now = options.now ?? Date.now;
  const tempRoot = options.tempRoot ?? tmpdir();
  const databaseFile = databaseFilePath(options.databaseUrl);
  if (!databaseFile) throw new DiagnosticsRefusal(400, REFUSAL_TEXTS.notFile);
  if (options.forbiddenFolders.some((folder) => isInside(tempRoot, folder))) throw new DiagnosticsRefusal(400, REFUSAL_TEXTS.publicFolder);
  if (exporting) throw new DiagnosticsRefusal(409, REFUSAL_TEXTS.running);

  exporting = true;
  let folder: string | null = null;
  let copy: ReturnType<typeof createClient> | null = null;
  try {
    mkdirSync(tempRoot, { recursive: true });
    removeStaleFolders(tempRoot, now());
    const databaseBytes = statSync(databaseFile).size;
    if (databaseBytes > MAX_DATABASE_BYTES) throw new DiagnosticsRefusal(413, REFUSAL_TEXTS.tooLarge);
    // Pages still in the write-ahead log are part of the snapshot too.
    const logBytes = existsSync(`${databaseFile}-wal`) ? statSync(`${databaseFile}-wal`).size : 0;
    const needed = DISK_COPIES * (databaseBytes + logBytes) + DISK_RESERVE_BYTES;
    if ((options.freeSpace ?? freeBytes)(tempRoot) < needed) throw new DiagnosticsRefusal(507, REFUSAL_TEXTS.noSpace);

    folder = mkdtempSync(path.join(tempRoot, TEMP_FOLDER_PREFIX));
    const copyFile = path.join(folder, "app.db");
    await snapshotDatabase(options.database, copyFile);

    copy = createClient({ url: `file:${copyFile}` });
    const droppedTables = await dropUnknownTables(copy, EXPECTED_TABLES);
    await maskCopy(copy);
    const exportedAt = now();
    const manifest = await buildManifest(copy, { now: exportedAt, buildRoot: options.buildRoot, env: options.env, droppedTables });
    copy.close();
    copy = null;

    if (statSync(copyFile).size > MAX_DATABASE_BYTES) throw new DiagnosticsRefusal(413, REFUSAL_TEXTS.tooLarge);
    const zip = await buildZip([
      { name: "app.db", data: readFileSync(copyFile) },
      { name: "MANIFEST.md", data: Buffer.from(renderMarkdown(manifest), "utf8") },
      { name: "manifest.json", data: Buffer.from(`${JSON.stringify(manifest, null, 2)}\n`, "utf8") },
    ], new Date(exportedAt));
    return { fileName: bundleFileName(exportedAt), zip };
  } finally {
    copy?.close();
    if (folder) rmSync(folder, { recursive: true, force: true });
    exporting = false;
  }
}
