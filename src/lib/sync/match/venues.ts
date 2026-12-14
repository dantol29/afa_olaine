// A venue by the text the source writes: its name or a remembered name variant, compared by name key. A number in the
// source is not used (neither LFF nor Viola gives one). Pure.
import { nameKey } from "@/lib/player-import";
import type { SyncSnapshot } from "@/lib/sync/types";

export type VenueMatch = { kind: "venue"; venueId: number } | { kind: "unknown" } | { kind: "many"; venueIds: number[] } | { kind: "none" };

export function matchVenue(venueText: string | null, venues: SyncSnapshot["venues"]): VenueMatch {
  if (venueText === null || venueText.trim() === "") return { kind: "none" };
  const key = nameKey(venueText);
  if (key === "") return { kind: "none" };
  const found = venues.filter((venue) =>
    nameKey(venue.name) === key || venue.aliases.some((alias) => alias.kind === "name" && nameKey(alias.value) === key));
  if (found.length === 1) return { kind: "venue", venueId: found[0].id };
  if (found.length > 1) return { kind: "many", venueIds: found.map((venue) => venue.id).sort((a, b) => a - b) };
  return { kind: "unknown" };
}
