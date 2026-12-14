import { isSameVenue } from "@/lib/venue";

// Which venue of the directory a place typed in an admin form means. Pure, so the event form (to show the venue's
// load and whether a new venue will be created) and the save (to store the venue) decide the same way.

export type VenueChoice = { name: string; aliases: readonly string[] };

/**
 * The exact name first, then a name or another spelling that differs only in case, punctuation or spacing
 * (src/lib/venue.ts): "Olaines stadions" and "olaines  stadions." are one venue (plan §7, required change 12). Null: a new venue.
 */
export function pickVenue<Venue extends VenueChoice>(venues: readonly Venue[], typed: string): Venue | null {
  const name = typed.trim();
  if (!name) return null;
  return venues.find((venue) => venue.name === name)
    ?? venues.find((venue) => isSameVenue(venue.name, name))
    ?? venues.find((venue) => venue.aliases.some((alias) => isSameVenue(alias, name)))
    ?? null;
}
