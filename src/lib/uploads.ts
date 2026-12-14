import { mkdir, unlink, writeFile } from "node:fs/promises";
import path from "node:path";

import { removePhotoLocation } from "@/lib/photo-location.mjs";
import { MAX_UPLOAD_FILE_BYTES } from "@/lib/upload-image";

// Deliberately NOT under public/: Next.js enumerates public/ into a
// build-time static-files manifest (see outputs.staticFiles), so a file
// written here after the last build is invisible to Next's static-asset
// serving and falls through to a (cached!) 404 page. Serving instead goes
// through the route handler at src/app/uploads/[...path]/route.ts, which
// reads this directory fresh on every request.
// path.resolve keeps an absolute UPLOADS_DIR as is (path.join would glue it under the app folder) and resolves a
// relative one, such as "public/uploads", against the app folder.
export const UPLOADS_ROOT = path.resolve(process.cwd(), process.env.UPLOADS_DIR || "uploads");

export const EXTENSION_BY_MIME_TYPE: Record<string, string> = {
  "image/jpeg": ".jpg",
  "image/png": ".png",
  "image/webp": ".webp",
};

/** Validates and writes an uploaded image under UPLOADS_ROOT, returning the
 *  root-relative URL to store (e.g. "/uploads/coaches/<uuid>.jpg"). The
 *  browser-supplied filename is never used — this sidesteps path-traversal
 *  and collision concerns entirely. */
export async function saveUploadedPhoto(
  file: File,
  subfolder: "coaches" | "players" | "clubs" | "articles" | "partners" | "club-pages" | "leagues" | "events" | "homepage",
): Promise<string> {
  const extension = EXTENSION_BY_MIME_TYPE[file.type];
  if (!extension) {
    throw new Error("Attēlam jābūt JPEG, PNG vai WebP formātā.");
  }
  if (file.size > MAX_UPLOAD_FILE_BYTES) {
    throw new Error("Attēls nedrīkst pārsniegt 5 MB.");
  }

  const filename = `${crypto.randomUUID()}${extension}`;
  const dir = path.join(UPLOADS_ROOT, subfolder);
  await mkdir(dir, { recursive: true });

  // A photo is public once stored; where it was taken must not be.
  const buffer = removePhotoLocation(Buffer.from(await file.arrayBuffer()));
  await writeFile(path.join(dir, filename), buffer);

  return `/uploads/${subfolder}/${filename}`;
}

/** The file behind a stored address; null when it is not one of ours to manage (an external address, a seeded
 *  build-time asset such as "/coach-portrait.png", or "/uploads/../app.db", which points outside the uploads folder). */
export function uploadedFilePath(photoUrl: string): string | null {
  if (!photoUrl.startsWith("/uploads/")) return null;
  const filePath = path.resolve(UPLOADS_ROOT, photoUrl.slice("/uploads/".length));
  return filePath.startsWith(UPLOADS_ROOT + path.sep) ? filePath : null;
}

/** Deletes a previously-uploaded photo from disk. Saves never call it, since a saved photo may be used by several
 *  records: only the clean-up of a failed upload (discardUploads in src/lib/admin-content-write.ts) and the owner's
 *  removal of unused photos (src/app/admin/(protected)/foto) do, as admin-content-write.test.ts checks. No-ops for
 *  null, for a URL that isn't ours, and for a file that's already gone. */
export async function deleteUploadedPhoto(photoUrl: string | null): Promise<void> {
  const filePath = photoUrl ? uploadedFilePath(photoUrl) : null;
  if (!filePath) return;

  try {
    await unlink(filePath);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") {
      throw error;
    }
  }
}
