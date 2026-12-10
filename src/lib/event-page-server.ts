import "server-only";

import { eq } from "drizzle-orm";
import { cache } from "react";

import { db } from "@/db/client";
import { eventTeams, events, photos, teams, venues } from "@/db/schema";
import type { PagePhoto } from "@/lib/club-page-media";
import { eventIdFromSlug, eventSlug } from "@/lib/event-path";
import { loadEventGallery } from "@/lib/gallery-server";
import { compareTeamOrder } from "@/lib/ordering";

export type EventPage = {
  id: number;
  title: string;
  date: string;
  endDate: string | null;
  startTime: string;
  endTime: string;
  /** The venue record the event is at: clash checks go by this id, never by the spelling of its name. */
  venueId: number;
  /** The venue's name. */
  location: string;
  /** The venue's address; null when there is none. */
  address: string | null;
  /** Sanitized when saved; null when there is none. */
  description: string | null;
  image: string | null;
  gallery: PagePhoto[];
  /** In the club's team order; empty when the event belongs to no team. */
  teams: { id: number; name: string }[];
};

/** One event for its public page; the admin's private notes are not read. */
export async function loadEventPage(id: number): Promise<EventPage | null> {
  const [event] = await db
    .select({
      id: events.id,
      title: events.title,
      date: events.date,
      endDate: events.endDate,
      startTime: events.startTime,
      endTime: events.endTime,
      venueId: events.venueId,
      location: venues.name,
      address: venues.address,
      description: events.description,
      image: photos.url,
    })
    .from(events)
    .innerJoin(venues, eq(venues.id, events.venueId))
    .leftJoin(photos, eq(photos.id, events.photoId))
    .where(eq(events.id, id));
  if (!event) return null;
  const [eventTeamRows, gallery] = await Promise.all([
    db.select({ id: teams.id, name: teams.name, sort: teams.sort })
      .from(eventTeams)
      .innerJoin(teams, eq(teams.id, eventTeams.teamId))
      .where(eq(eventTeams.eventId, id)),
    loadEventGallery(id),
  ]);
  return {
    ...event,
    address: event.address?.trim() || null,
    gallery,
    teams: eventTeamRows.sort(compareTeamOrder).map(({ id: teamId, name }) => ({ id: teamId, name })),
  };
}

/** The event an address (/notikumi/<title>-<id>) opens, found by the id at its end, and whether the address is its
 *  current one; an address with an older title, or the id alone, moves there. Ids are kept by the translation to
 *  schema 1.0.0, so an address saved before it opens the same event. */
export async function loadEventByAddress(address: string): Promise<{ event: EventPage; isCurrentAddress: boolean } | null> {
  const id = eventIdFromSlug(address);
  const event = id === null ? null : await loadEventPage(id);
  return event ? { event, isCurrentAddress: address === eventSlug(event.id, event.title) } : null;
}

export const getEventByAddress = cache(loadEventByAddress);
