// Whether two bookings of one venue get in each other's way. Used by the admin forms and lists. Times are Riga wall-clock ("YYYY-MM-DD" + "HH:MM"), compared as minutes on one line, so no
// time zone is involved and a booking that runs past midnight still compares correctly.
//
// - red ("cannot"): a game shares the venue with anything at an overlapping time, or anything ends less than
//   GAME_BUFFER_MINUTES before a game starts or starts less than that after it ends (warm-up, pitch preparation);
// - orange ("check"): two bookings without a game overlap: an event may or may not need all of the place;
// - anything else, a different venue or a free gap, is no clash.
// One venue is one venue record (plan §7, required change 12): its spellings in the sources are its aliases, so two
// bookings of one record clash whatever they were called, and two records with similar names never do.
// Neither level blocks saving: the admin decides.

export const GAME_BUFFER_MINUTES = 30;
const MINUTES_PER_DAY = 1440;
const DAY_MS = 86_400_000;

export type BookingKind = "game" | "event";
export type ClashLevel = "red" | "orange";

export type VenueBooking = {
  /** The calendar uid, e.g. "event-3", "game-12". */
  key: string;
  kind: BookingKind;
  title: string;
  /** The venue's name, for display. */
  location: string | null;
  /** The venue record: what clashes are decided by. Null only for an entry a form is still planning. */
  venueId: number | null;
  date: string;
  startTime: string;
  /** The day it ends, when that is not `date`. */
  endDate?: string;
  endTime: string;
  /** A game's championship; absent or null for an event or when unknown. */
  championshipId?: number | null;
};

/** The free time two bookings need between them. Games of one championship need none: their organiser lays them out,
 *  and a futsal gathering or a children's festival plays one game straight after another. */
export function gameGap(first: { championshipId?: number | null }, second: { championshipId?: number | null }): number {
  return first.championshipId != null && first.championshipId === second.championshipId ? 0 : GAME_BUFFER_MINUTES;
}

/** What is being planned, from a form or a list row. Without a venue record it clashes with nothing. */
export type PlannedBooking = Pick<VenueBooking, "kind" | "location" | "date" | "startTime" | "endDate" | "endTime"> & {
  venueId?: number | null;
  championshipId?: number | null;
};

export type VenueClash = { booking: VenueBooking; level: ClashLevel };

/** Minutes from 1970-01-01 00:00 on Riga's wall clock. */
export function wallClockMinutes(date: string, time: string): number {
  const days = Math.round(Date.parse(`${date}T00:00:00Z`) / DAY_MS);
  const [hours, minutes] = time.split(":").map(Number);
  return days * MINUTES_PER_DAY + hours * 60 + minutes;
}

function span(booking: PlannedBooking): { start: number; end: number } | null {
  const start = wallClockMinutes(booking.date, booking.startTime);
  const end = wallClockMinutes(booking.endDate ?? booking.date, booking.endTime);
  return Number.isFinite(start) && Number.isFinite(end) && end > start ? { start, end } : null;
}

export function clashLevel(first: PlannedBooking, second: PlannedBooking): ClashLevel | null {
  if (first.venueId == null || first.venueId !== second.venueId) return null;
  const a = span(first);
  const b = span(second);
  if (!a || !b) return null;
  const hasGame = first.kind === "game" || second.kind === "game";
  const gap = hasGame ? gameGap(first, second) : 0;
  if (!(a.start < b.end + gap && b.start < a.end + gap)) return null;
  return hasGame ? "red" : "orange";
}

/** The bookings at the planned entry's venue record, whatever the names say: another venue with the same or a similar
 *  name is another place, and a spelling of this one is still this place. None before a venue is picked. */
export function bookingsAtVenue(planned: Pick<PlannedBooking, "venueId">, bookings: readonly VenueBooking[]): VenueBooking[] {
  return planned.venueId == null ? [] : bookings.filter((booking) => booking.venueId === planned.venueId);
}

/** The bookings that clash with the planned one, red first, then by start. */
export function findVenueClashes(planned: PlannedBooking, bookings: readonly VenueBooking[]): VenueClash[] {
  return bookings
    .flatMap((booking) => {
      const level = clashLevel(planned, booking);
      return level ? [{ booking, level }] : [];
    })
    .sort(
      (a, b) =>
        Number(a.level === "orange") - Number(b.level === "orange") ||
        wallClockMinutes(a.booking.date, a.booking.startTime) - wallClockMinutes(b.booking.date, b.booking.startTime),
    );
}

/** The worst level among clashes, or null when there are none. */
export function worstLevel(clashes: readonly VenueClash[]): ClashLevel | null {
  if (clashes.some((clash) => clash.level === "red")) return "red";
  return clashes.length > 0 ? "orange" : null;
}

export type VenueClashPair = { level: ClashLevel; first: VenueBooking; second: VenueBooking };

/** Red clashes (see clashLevel) for the admin home, by date. Orange ones are left out: two of the club's teams
 *  sharing a pitch is the usual arrangement, and it is shown while planning in the forms and date lists. */
export function venueClashPairs(bookings: readonly VenueBooking[]): VenueClashPair[] {
  const pairs: VenueClashPair[] = [];
  for (let i = 0; i < bookings.length; i++) {
    for (let j = i + 1; j < bookings.length; j++) {
      const [first, second] = [bookings[i], bookings[j]];
      if (clashLevel(first, second) !== "red") continue;
      const [earlier, later] = wallClockMinutes(first.date, first.startTime) <= wallClockMinutes(second.date, second.startTime) ? [first, second] : [second, first];
      pairs.push({ level: "red", first: earlier, second: later });
    }
  }
  return pairs.sort((a, b) => wallClockMinutes(a.first.date, a.first.startTime) - wallClockMinutes(b.first.date, b.first.startTime));
}

const MAX_CLASH_DAYS = 366;

function dateKeyOfDay(day: number): string {
  return new Date(day * DAY_MS).toISOString().slice(0, 10);
}

/** The days ("YYYY-MM-DD") on which two clashing bookings get in each other's way: the days they share, or, when
 *  they only come too close (less than the game buffer apart), the day or two around that gap. Lets a multi-day
 *  event be marked only on the day of the clash, not on all of its days. Empty when they do not clash at all. */
export function clashDates(first: PlannedBooking, second: PlannedBooking): string[] {
  const a = span(first);
  const b = span(second);
  if (!a || !b || !clashLevel(first, second)) return [];
  const latestStart = Math.max(a.start, b.start);
  const earliestEnd = Math.min(a.end, b.end);
  // Overlapping, the clash is the shared time; only too close, it is the gap between the two.
  const from = Math.min(latestStart, earliestEnd);
  const to = Math.max(latestStart, earliestEnd);
  // A span ending exactly at midnight does not reach into the next day.
  const lastMinute = to > from ? to - 1 : to;
  const dates: string[] = [];
  const firstDay = Math.floor(from / MINUTES_PER_DAY);
  // A year of days at most: a longer booking stored before the limit must not list thousands of them.
  const lastDay = Math.min(Math.floor(lastMinute / MINUTES_PER_DAY), firstDay + MAX_CLASH_DAYS);
  for (let day = firstDay; day <= lastDay; day++) dates.push(dateKeyOfDay(day));
  return dates;
}
