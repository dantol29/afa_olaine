import "server-only";

import { eq } from "drizzle-orm";

import { partners } from "@/db/schema";
import {
  AdminInputError, photoIdFor, saveAsAdmin, storeUploads, uploadedFiles, type SaveResult, type StoredUpload,
} from "@/lib/admin-content-write";
import { parsePartnerInput } from "@/lib/admin-input/partners";

// Saves of the partners screen, kept apart from the Server Actions so tests can run them. The logo is a `photos` row
// whose width and height size it in the partners bar; a new logo replaces the link, the old photo and file stay
// (plan §7, required change 7).

type AfterCommit = () => void | Promise<void>;

const UPLOAD_FOLDER = "partners";

/** Creates the partner (partnerId null) or saves its edit; a new partner needs a logo. */
export async function savePartner(partnerId: number | null, formData: FormData, afterCommit: AfterCommit): Promise<SaveResult<{ id: number }>> {
  const parsed = parsePartnerInput(formData);
  if (parsed.error !== undefined) return { error: parsed.error };
  const [logoFile] = uploadedFiles(formData, "logo");
  if (partnerId === null && !logoFile) return { error: "Logotips ir obligāts." };

  let uploads: StoredUpload[];
  try {
    uploads = await storeUploads(logoFile ? [logoFile] : [], UPLOAD_FOLDER);
  } catch (error) {
    return { error: (error as Error).message };
  }

  return saveAsAdmin(uploads, afterCommit, async (writer) => {
    const photoId = uploads[0] ? await photoIdFor(writer, uploads[0]) : undefined;
    if (partnerId === null) {
      const { id } = await writer.insert(partners, { ...parsed, photoId: photoId!, createdAt: Date.now() });
      return { id };
    }
    const [existing] = await writer.tx.select({ id: partners.id }).from(partners).where(eq(partners.id, partnerId));
    if (!existing) throw new AdminInputError("Partneris nav atrasts.");
    const { id } = await writer.update(partners, { id: partnerId }, { ...parsed, photoId });
    return { id };
  });
}

/** Deletes the partner (journaled); its logo photo and file stay. Already gone: nothing. */
export async function deletePartner(partnerId: number, afterCommit: AfterCommit): Promise<SaveResult<null>> {
  return saveAsAdmin([], afterCommit, async (writer) => {
    const [existing] = await writer.tx.select({ id: partners.id }).from(partners).where(eq(partners.id, partnerId));
    if (existing) await writer.remove(partners, { id: partnerId });
    return null;
  });
}
