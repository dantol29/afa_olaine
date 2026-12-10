import "server-only";

import { eq, inArray } from "drizzle-orm";

import { articlePhotos, articles, articleTeams, staff, teams } from "@/db/schema";
import {
  AdminInputError, photoIdFor, saveAsAdmin, storeUploads, uploadedFiles, writeGallery, type SaveResult, type StoredUpload,
} from "@/lib/admin-content-write";
import { parseArticleInput } from "@/lib/admin-input/articles";
import { ensureUniqueArticleSlug } from "@/lib/admin-slugs";
import type { AuditWriter } from "@/lib/write/audit-write";

// Saves of the news screen, kept apart from the Server Actions so tests can run them (no session, cookies or cache
// reset there). The cover is required; a new cover or new gallery photos replace the old ones, and "Noņemt esošos
// attēlus" empties the gallery, as before — the replaced photos and their files stay (plan §7, required change 7).

type AfterCommit = () => void | Promise<void>;

const UPLOAD_FOLDER = "articles";

/** A team or author picked in the form may have been deleted in another tab meanwhile. */
async function requireChoices(writer: AuditWriter, teamIds: readonly number[], authorStaffId: number | null) {
  if (teamIds.length > 0) {
    const found = await writer.tx.select({ id: teams.id }).from(teams).where(inArray(teams.id, [...teamIds]));
    if (found.length !== teamIds.length) throw new AdminInputError("Kāda no izvēlētajām komandām vairs nav atrodama.");
  }
  if (authorStaffId !== null) {
    const [author] = await writer.tx.select({ id: staff.id }).from(staff).where(eq(staff.id, authorStaffId));
    if (!author) throw new AdminInputError("Izvēlētais autors vairs nav atrodams.");
  }
}

/** Makes the article's teams exactly `teamIds`; unchanged links are not rewritten, so they add nothing to the journal. */
async function writeArticleTeams(writer: AuditWriter, articleId: number, teamIds: readonly number[]) {
  const current = await writer.tx.select({ teamId: articleTeams.teamId }).from(articleTeams).where(eq(articleTeams.articleId, articleId));
  const currentIds = new Set(current.map((row) => row.teamId));
  for (const teamId of currentIds) if (!teamIds.includes(teamId)) await writer.remove(articleTeams, { articleId, teamId });
  for (const teamId of teamIds) if (!currentIds.has(teamId)) await writer.insert(articleTeams, { articleId, teamId });
}

/** Creates the article (articleId null) or saves its edit; the slug is fixed at creation so its address never changes. */
export async function saveArticle(articleId: number | null, formData: FormData, afterCommit: AfterCommit): Promise<SaveResult<{ id: number }>> {
  const parsed = parseArticleInput(formData);
  if (parsed.error !== undefined) return { error: parsed.error };
  const [coverFile] = uploadedFiles(formData, "image");
  if (articleId === null && !coverFile) return { error: "Attēls ir obligāts." };
  const galleryFiles = uploadedFiles(formData, "highlights");
  const removeGallery = formData.get("removeHighlights") === "on";

  let uploads: StoredUpload[];
  try {
    uploads = await storeUploads(coverFile ? [coverFile, ...galleryFiles] : galleryFiles, UPLOAD_FOLDER);
  } catch (error) {
    return { error: (error as Error).message };
  }
  const coverUpload = coverFile ? uploads[0] : undefined;
  const galleryUploads = coverFile ? uploads.slice(1) : uploads;

  const { baseSlug, teamIds, ...fields } = parsed;
  return saveAsAdmin(uploads, afterCommit, async (writer) => {
    await requireChoices(writer, teamIds, fields.authorStaffId);
    const coverId = coverUpload ? await photoIdFor(writer, coverUpload) : undefined;
    let id: number;
    if (articleId === null) {
      const slug = await ensureUniqueArticleSlug(baseSlug, undefined, writer.tx);
      ({ id } = await writer.insert(articles, { ...fields, slug, photoId: coverId!, createdAt: Date.now() }));
    } else {
      const [existing] = await writer.tx.select({ id: articles.id }).from(articles).where(eq(articles.id, articleId));
      if (!existing) throw new AdminInputError("Raksts nav atrasts.");
      ({ id } = await writer.update(articles, { id: articleId }, { ...fields, photoId: coverId }));
    }
    await writeArticleTeams(writer, id, teamIds);
    if (galleryUploads.length > 0 || removeGallery) {
      const items = [];
      for (const upload of galleryUploads) items.push({ photoId: await photoIdFor(writer, upload), alt: null, caption: null });
      await writeGallery(writer, { table: articlePhotos, ownerId: id }, items);
    }
    return { id };
  });
}

/** Deletes the article with its team links and gallery rows (each journaled); its photos and their files stay. Already gone: nothing. */
export async function deleteArticle(articleId: number, afterCommit: AfterCommit): Promise<SaveResult<null>> {
  return saveAsAdmin([], afterCommit, async (writer) => {
    const [existing] = await writer.tx.select({ id: articles.id }).from(articles).where(eq(articles.id, articleId));
    if (existing) await writer.remove(articles, { id: articleId });
    return null;
  });
}
