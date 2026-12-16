"use client";

import { HelpTip } from "@/components/admin/help-tip";
import { Busy } from "@/components/admin/spinner";
import { bookingsAtVenue, clashLevel, wallClockMinutes, worstLevel, type ClashLevel, type PlannedBooking, type VenueBooking, type VenueClash } from "@/lib/venue-clash";

import { useVenueBookings } from "./use-venue-bookings";
import { formatDate } from "@/lib/date-display";
import { formatEventSpan } from "@/lib/event-dates";

const ROW_STYLE: Record<ClashLevel | "none", string> = {
  red: "border-l-4 border-danger-bright bg-danger-bright/10",
  orange: "border-l-4 border-warning bg-warning/10",
  none: "border-l-4 border-transparent text-fg-subtle",
};

const SUMMARY: Record<ClashLevel, { text: string; style: string }> = {
  red: { text: "🔴 Nevar: spēle un cits ieraksts šajā vietā pārklājas vai starp tiem ir mazāk par 30 min.", style: "text-danger-bright" },
  orange: { text: "🟠 Pārbaudi: vietā tajā pašā laikā ir vēl kāds pasākums.", style: "text-warning" },
};

/** "17:00–18:30" on the form's own day, "06.12. 17:00–18:30" on another, "05.12. 10:00 – 07.12. 16:00" for several
 *  days (each day with its own time). */
function whenText(booking: VenueBooking, formDate?: string) {
  if (booking.endDate) return formatEventSpan(booking.date, booking.startTime, booking.endDate, booking.endTime);
  const day = booking.date === formDate ? "" : `${formatDate(booking.date)} `;
  return `${day}${booking.startTime}–${booking.endTime}`;
}

/** "Vietas noslodze": every booking of the club at the form's place on its date, the ones that clash with the form's
 *  time marked red or orange (see src/lib/venue-clash.ts). Advisory only: it never blocks saving. */
export function VenueLoad({ planned, excludeKey }: { planned: PlannedBooking; excludeKey?: string }) {
  const { date } = planned;
  const lastDay = planned.endDate && planned.endDate > date ? planned.endDate : date;
  const venue = useVenueBookings(date, lastDay);

  if (!date || !planned.location?.trim()) {
    return <p className="mt-2 text-xs text-fg-subtle">Vietas noslodze: izvēlies datumu un vietu.</p>;
  }
  // Only a venue of the directory has a load; a typed name no venue has is created when saving, and starts empty.
  if (planned.venueId == null) {
    return <p className="mt-2 text-xs text-fg-subtle">Vietas noslodze: jauna vieta, tajā vēl nav ierakstu.</p>;
  }
  if (venue.status === "loading" || venue.status === "idle") return <p className="mt-2 text-xs text-fg-subtle"><Busy>Vietas noslodze: ielādē…</Busy></p>;
  if (venue.status === "failed") return <p className="mt-2 text-xs text-brand">Vietas noslodzi neizdevās ielādēt.</p>;
  const plannedStart = planned.startTime ? wallClockMinutes(date, planned.startTime) : null;
  const rows = bookingsAtVenue(planned, venue.bookings)
    .filter((booking) => booking.key !== excludeKey)
    .map((booking) => ({ booking, level: planned.startTime && planned.endTime ? clashLevel(planned, booking) : null }))
    // The neighbouring days only matter when they clash.
    .filter((row) => (row.booking.date <= lastDay && (row.booking.endDate ?? row.booking.date) >= date) || row.level !== null)
    .sort((a, b) => wallClockMinutes(a.booking.date, a.booking.startTime) - wallClockMinutes(b.booking.date, b.booking.startTime));
  const worst = worstLevel(rows.flatMap((row) => (row.level ? [{ booking: row.booking, level: row.level }] : [])));

  return (
    <section aria-label="Vietas noslodze" className="mt-3 rounded-lg border border-line-strong p-3 text-sm">
      <h3 className="text-xs font-semibold uppercase tracking-wide text-fg-subtle">Vietas <span className="whitespace-nowrap">noslodze <HelpTip topic="game.venueLoad" label="Vietas noslodze" /></span></h3>
      {worst ? (
        <p className={`mt-1 font-semibold ${SUMMARY[worst].style}`}>{SUMMARY[worst].text}</p>
      ) : (
        plannedStart !== null && planned.endTime && <p className="mt-1 text-success">Šajā laikā vieta ir brīva.</p>
      )}
      {rows.length === 0 ? (
        <p className="mt-1 text-fg-subtle">Šajā dienā šajā vietā citu ierakstu nav.</p>
      ) : (
        <ul className="mt-2 space-y-1">
          {rows.map(({ booking, level }) => (
            // Two lines: when on the first, what on the second, so a long date and time never wrap into the title.
            <li key={booking.key} className={`rounded px-2 py-1 ${ROW_STYLE[level ?? "none"]}`}>
              <span className="block tabular-nums">{whenText(booking, date)}</span>
              <span className="block min-w-0 truncate">{booking.title}</span>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

/** The clash of one row in a list of dates: the worst level and the first clash, with how many more there are. */
export function VenueClashNote({ clashes }: { clashes: readonly VenueClash[] }) {
  const level = worstLevel(clashes);
  if (!level) return null;
  const [first, ...rest] = clashes;
  return (
    <span className={`block text-xs font-semibold ${level === "red" ? "text-danger-bright" : "text-warning"}`}>
      {level === "red" ? "🔴" : "🟠"} {first.booking.title} {whenText(first.booking, first.booking.date)}, {first.booking.location}
      {rest.length > 0 && ` (+${rest.length})`}
    </span>
  );
}
