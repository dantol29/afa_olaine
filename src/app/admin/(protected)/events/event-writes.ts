import "server-only";

import { eq, inArray } from "drizzle-orm";

import { eventPhotos, events, eventTeams, teams, venueAliases, venues } from "@/db/schema";
import {
  AdminInputError, photoIdFor, saveAsAdmin, storeUploads, uploadedFiles, writeGallery, type SaveResult, type StoredUpload,
} from "@/lib/admin-content-write";
import { parseEventInput } from "@/lib/admin-input/events";
import { pickVenue } from "@/lib/admin-venue-choice";
import type { AuditWriter } from "@/lib/write/audit-write";

// Saves of the events screen, kept apart from the Server Actions so tests can run them. The place is a venue of the
// directory: the typed name picks the venue it already is (its name or another spelling of it), and a name no venue
// has creates a new one ("jauna vieta"). Photos work as for news: a new main photo or new gallery photos replace the
// old ones, the "Noņemt" boxes unlink them; the photos and their files stay (plan §7, required change 7).

type AfterCommit = () => void | Promise<void>;

const UPLOAD_FOLDER = "events";

/** The venue a typed place name means (pickVenue: the same venue however it is spelled, plan §7, required change 12), or a new one. */
export async function resolveVenue(writer: AuditWriter, name: string): Promise<number> {
  // One after the other: statements of one transaction share its connection.
  const venueRows = await writer.tx.select({ id: venues.id, name: venues.name }).from(venues);
  const aliasRows = await writer.tx.select({ venueId: venueAliases.ownerId, value: venueAliases.value })
    .from(venueAliases)
    .where(eq(venueAliases.kind, "name"));
  const known = venueRows.map((venue) => ({
    ...venue,
    aliases: aliasRows.filter((alias) => alias.venueId === venue.id).map((alias) => alias.value),
  }));
  const venue = pickVenue(known, name);
  if (venue) return venue.id;
  const created = await writer.insert(venues, { name, createdAt: Date.now() });
  return created.id;
}

/** Makes the event's teams exactly `teamIds`; unchanged links are not rewritten, so they add nothing to the journal. */
async function writeEventTeams(writer: AuditWriter, eventId: number, teamIds: readonly number[]) {
  if (teamIds.length > 0) {
    const found = await writer.tx.select({ id: teams.id }).from(teams).where(inArray(teams.id, [...teamIds]));
    if (found.length !== teamIds.length) throw new AdminInputError("Kāda no izvēlētajām komandām vairs nav atrodama.");
  }
  const current = await writer.tx.select({ teamId: eventTeams.teamId }).from(eventTeams).where(eq(eventTeams.eventId, eventId));
  const currentIds = new Set(current.map((row) => row.teamId));
  for (const teamId of currentIds) if (!teamIds.includes(teamId)) await writer.remove(eventTeams, { eventId, teamId });
  for (const teamId of teamIds) if (!currentIds.has(teamId)) await writer.insert(eventTeams, { eventId, teamId });
}

/** Creates the event (eventId null) or saves its edit. */
export async function saveEvent(eventId: number | null, formData: FormData, afterCommit: AfterCommit): Promise<SaveResult<{ id: number }>> {
  const parsed = parseEventInput(formData);
  if (parsed.error !== undefined) return { error: parsed.error };
  const [imageFile] = uploadedFiles(formData, "image");
  const galleryFiles = uploadedFiles(formData, "gallery");
  const removeImage = formData.get("removeImage") === "on";
  const removeGallery = formData.get("removeGallery") === "on";

  let uploads: StoredUpload[];
  try {
    uploads = await storeUploads(imageFile ? [imageFile, ...galleryFiles] : galleryFiles, UPLOAD_FOLDER);
  } catch (error) {
    return { error: (error as Error).message };
  }
  const imageUpload = imageFile ? uploads[0] : undefined;
  const galleryUploads = imageFile ? uploads.slice(1) : uploads;

  const { teamIds, location, ...fields } = parsed;
  return saveAsAdmin(uploads, afterCommit, async (writer) => {
    const venueId = await resolveVenue(writer, location);
    // A new photo wins over the "remove" box; neither keeps the current one.
    const photoId = imageUpload ? await photoIdFor(writer, imageUpload) : removeImage ? null : undefined;
    let id: number;
    if (eventId === null) {
      ({ id } = await writer.insert(events, { ...fields, venueId, photoId: photoId ?? null, createdAt: Date.now() }));
    } else {
      const [existing] = await writer.tx.select({ id: events.id }).from(events).where(eq(events.id, eventId));
      if (!existing) throw new AdminInputError("Notikums nav atrasts.");
      ({ id } = await writer.update(events, { id: eventId }, { ...fields, venueId, photoId }));
    }
    await writeEventTeams(writer, id, teamIds);
    if (galleryUploads.length > 0 || removeGallery) {
      const items = [];
      for (const upload of galleryUploads) items.push({ photoId: await photoIdFor(writer, upload), alt: null, caption: null });
      await writeGallery(writer, { table: eventPhotos, ownerId: id }, items);
    }
    return { id };
  });
}

/** Deletes the event with its team links and gallery rows (each journaled); its venue, photos and files stay. */
export async function deleteEvent(eventId: number, afterCommit: AfterCommit): Promise<SaveResult<null>> {
  return saveAsAdmin([], afterCommit, async (writer) => {
    const [existing] = await writer.tx.select({ id: events.id }).from(events).where(eq(events.id, eventId));
    if (existing) await writer.remove(events, { id: eventId });
    return null;
  });
}
