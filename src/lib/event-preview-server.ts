import "server-only";

import { eq, inArray } from "drizzle-orm";

import { db } from "@/db/client";
import { events, photos, teams, venueAliases, venues } from "@/db/schema";
import { parseEventInput, parseTeamIds } from "@/lib/admin-input/events";
import { pickVenue } from "@/lib/admin-venue-choice";
import { MAX_RAW_BODY_LENGTH } from "@/lib/content-limits";
import { storedEndDate } from "@/lib/event-dates";
import { eventPath } from "@/lib/event-path";
import { GALLERY_LIST_FIELD, previewGallery, type SavedGalleryPhoto } from "@/lib/gallery-list";
import { loadEventGalleryRows } from "@/lib/gallery-server";
import { compareTeamOrder } from "@/lib/ordering";
import type { EventPreview } from "@/lib/page-preview";
import { richTextHasContent, sanitizeRichText } from "@/lib/rich-text";

// «Priekšskatīt» of an event: the page the public one would be if the form (sent without its files) were saved now.
// Nothing is written, not even the venue a new place name would add. `id` is null for a new event (a copy too); a
// chosen photo or gallery is put in by the browser.

/** The venue a save would take for the typed place (pickVenue, as resolveVenue of the saves), if it exists already. */
async function findVenue(typed: string) {
  const [venueRows, aliasRows] = await Promise.all([
    db.select({ id: venues.id, name: venues.name, address: venues.address }).from(venues),
    db.select({ venueId: venueAliases.ownerId, value: venueAliases.value }).from(venueAliases).where(eq(venueAliases.kind, "name")),
  ]);
  return pickVenue(
    venueRows.map((venue) => ({ ...venue, aliases: aliasRows.filter((alias) => alias.venueId === venue.id).map((alias) => alias.value) })),
    typed,
  );
}

async function loadTeamNames(ids: number[]) {
  if (ids.length === 0) return [];
  const rows = await db.select({ id: teams.id, name: teams.name, sort: teams.sort }).from(teams).where(inArray(teams.id, ids));
  return rows.sort(compareTeamOrder).map(({ id, name }) => ({ id, name }));
}

async function loadSavedImage(id: number) {
  const [saved] = await db.select({ image: photos.url }).from(events).leftJoin(photos, eq(photos.id, events.photoId)).where(eq(events.id, id));
  return saved ?? null;
}

export async function buildEventPreview(
  id: number | null, data: FormData,
): Promise<EventPreview & { problems: string[]; savedGallery: SavedGalleryPhoto[] }> {
  const text = (name: string) => String(data.get(name) ?? "").trim();
  const parsed = parseEventInput(data);
  const problems = parsed.error === undefined ? [] : [`Saglabāt vēl nevarēs: ${parsed.error}`];
  const title = text("title");
  const date = text("date");
  const rawDescription = String(data.get("description") ?? "");
  const description = rawDescription.length > MAX_RAW_BODY_LENGTH ? "" : sanitizeRichText(rawDescription);
  const descriptionHtml = richTextHasContent(description) ? description : null;
  const saved = id === null ? null : await loadSavedImage(id);
  const [venue, eventTeams, rows] = await Promise.all([
    findVenue(text("location")),
    loadTeamNames(parseTeamIds(data)),
    saved ? loadEventGalleryRows(id!) : [],
  ]);
  const { gallery, problem } = previewGallery(data.get(GALLERY_LIST_FIELD), rows);
  if (problem) problems.push(`Saglabāt vēl nevarēs: ${problem}`);
  return {
    event: {
      id: id ?? 0,
      title: title || "Nosaukums",
      date,
      endDate: storedEndDate(date, text("endDate")),
      startTime: text("startTime"),
      endTime: text("endTime"),
      venueId: venue?.id ?? 0,
      location: venue?.name ?? text("location"),
      address: venue?.address?.trim() || null,
      description: descriptionHtml,
      image: saved && data.get("removeImage") !== "on" ? saved.image : null,
      gallery,
      teams: eventTeams,
    },
    descriptionHtml,
    shareAddress: saved ? eventPath(id!, title) : null,
    problems,
    savedGallery: rows.map(({ id: rowId, src, alt }) => ({ id: rowId, src, alt })),
  };
}
