// Helpers for the tests of the admin content saves (news, events, club pages, partners, settings): image files that
// pass the upload's size probe, files of existing photos placed on disk, and the journal rows a save added.
import { existsSync, mkdirSync, readdirSync, writeFileSync } from "node:fs";
import path from "node:path";

import { asc, gt } from "drizzle-orm";

import { GET } from "@/app/uploads/[...path]/route";
import * as schema from "@/db/schema";
import { UPLOADS_ROOT } from "@/lib/uploads";

import { db } from "./db";

const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
const IHDR_LENGTH = 13;

/** A PNG header with the given size: enough for the size probe (image-size reads only the IHDR chunk). */
export function pngFile(width = 640, height = 480, name = "photo.png"): File {
  const bytes = new Uint8Array(8 + 8 + IHDR_LENGTH + 4);
  const view = new DataView(bytes.buffer);
  bytes.set(PNG_SIGNATURE, 0);
  view.setUint32(8, IHDR_LENGTH);
  bytes.set([...("IHDR")].map((char) => char.charCodeAt(0)), 12);
  view.setUint32(16, width);
  view.setUint32(20, height);
  bytes.set([8, 2, 0, 0, 0], 24);
  return new File([bytes], name, { type: "image/png" });
}

/** A file declared as PNG whose bytes are not an image: the upload refuses it. */
export function brokenImageFile(): File {
  return new File([new Uint8Array(64)], "broken.png", { type: "image/png" });
}

function diskPath(url: string): string {
  return path.join(UPLOADS_ROOT, url.slice("/uploads/".length));
}

/** Writes a file for a photo address of the dataset, so a test can see whether a save leaves it. */
export function placeFile(url: string): void {
  mkdirSync(path.dirname(diskPath(url)), { recursive: true });
  writeFileSync(diskPath(url), "photo");
}

export function fileExists(url: string): boolean {
  return existsSync(diskPath(url));
}

/** The HTTP status the site's /uploads route answers for a photo address: 200 means the photo is still shown. */
export async function servedStatus(url: string): Promise<number> {
  const segments = url.slice("/uploads/".length).split("/");
  const response = await GET(new Request(`http://localhost:3000${url}`), { params: Promise.resolve({ path: segments }) });
  return response.status;
}

/** Every file under the uploads folder of one subfolder ("articles", "events", …). */
export function filesIn(folder: string): string[] {
  const directory = path.join(UPLOADS_ROOT, folder);
  return existsSync(directory) ? readdirSync(directory).map((name) => `/uploads/${folder}/${name}`) : [];
}

/** The id of the last journal row so far; journalSince(mark) then lists what a save added. */
export async function journalMark(): Promise<number> {
  const rows = await db.select({ id: schema.auditLog.id }).from(schema.auditLog);
  return rows.reduce((max, row) => Math.max(max, row.id), 0);
}

export async function journalSince(mark: number) {
  const rows = await db.select().from(schema.auditLog).where(gt(schema.auditLog.id, mark)).orderBy(asc(schema.auditLog.id));
  return rows.map((row) => ({
    actor: row.actor,
    table: row.tableName,
    action: row.action,
    key: row.recordKey,
    before: row.beforeJson ? JSON.parse(row.beforeJson) as Record<string, unknown> : null,
    after: row.afterJson ? JSON.parse(row.afterJson) as Record<string, unknown> : null,
  }));
}

/** "table action" per journal row, for compact comparisons. */
export function journalSummary(rows: Awaited<ReturnType<typeof journalSince>>): string[] {
  return rows.map((row) => `${row.table} ${row.action}`);
}
