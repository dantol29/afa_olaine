import { eq } from "drizzle-orm";
import { notFound } from "next/navigation";

import { RecordCard } from "@/components/admin/record-card";
import { db } from "@/db/client";
import { events, eventTeams, photos, venues } from "@/db/schema";
import { copySourceId } from "@/lib/admin-copy";
import { getEventTitleHints, getTeamGroups, getTeamOptions, getVenueOptions } from "@/lib/admin-form-hints";
import { requireAdmin } from "@/lib/admin-session";
import { loadEventGalleryRows } from "@/lib/gallery-server";
import { getEventBorderStripe } from "@/lib/schedule-server";
import type { SearchParamValue } from "@/lib/url-state";

import { EventForm, type EventFormValues } from "./event-form";

async function findEvent(eventId: number): Promise<EventFormValues | undefined> {
  if (!Number.isSafeInteger(eventId)) return undefined;
  const [event] = await db
    .select({
      title: events.title,
      date: events.date,
      endDate: events.endDate,
      startTime: events.startTime,
      endTime: events.endTime,
      location: venues.name,
      notes: events.notes,
      description: events.description,
      image: photos.url,
    })
    .from(events)
    .innerJoin(venues, eq(venues.id, events.venueId))
    .leftJoin(photos, eq(photos.id, events.photoId))
    .where(eq(events.id, eventId));
  if (!event) return undefined;
  const [teamRows, gallery] = await Promise.all([
    db.select({ teamId: eventTeams.teamId }).from(eventTeams).where(eq(eventTeams.eventId, eventId)),
    loadEventGalleryRows(eventId),
  ]);
  return { ...event, teamIds: teamRows.map((row) => row.teamId), gallery: gallery.map(({ id, src, caption }) => ({ id, src, caption: caption ?? "" })) };
}

export default async function AdminEventFormPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<Record<string, SearchParamValue>>;
}) {
  await requireAdmin();
  const [{ id }, query] = await Promise.all([params, searchParams]);
  const [teamOptions, teamGroups, titles, venueOptions, borderStripe] = await Promise.all([
    getTeamOptions(),
    getTeamGroups(),
    getEventTitleHints(),
    getVenueOptions(),
    getEventBorderStripe(),
  ]);
  const hints = { titles, venues: venueOptions, borderStripe };

  if (id === "new") {
    // `?kopija=<id>` opens the new-event form filled from that event; an unknown id opens an empty form.
    const sourceId = copySourceId(query);
    const source = sourceId === null ? undefined : await findEvent(sourceId);
    return <EventForm mode="create" teamOptions={teamOptions} teamGroups={teamGroups} copyOf={source} hints={hints} />;
  }

  const eventId = Number(id);
  const event = await findEvent(eventId);
  if (!event) notFound();

  return (
    <RecordCard title={event.title} basePath={`/admin/events/${eventId}`} table={events} recordId={eventId} tab={query.tab}>
      <EventForm mode="edit" eventId={eventId} event={event} teamOptions={teamOptions} teamGroups={teamGroups} hints={hints} />
    </RecordCard>
  );
}
