import "server-only";

import { and, eq, gte, inArray, lte, ne } from "drizzle-orm";

import { championships, entries, entryTeams, events, games } from "@/db/schema";
import { loadGameLines } from "@/lib/admin-sports-data";
import { formatFullDate } from "@/lib/date-display";
import { addWallClockMinutes, gameEnd } from "@/lib/rules/time";
import { eventBooking, gameBooking, teamGameClashes, venueClashes, type VenueBooking } from "@/lib/rules/warnings";
import type { Executor } from "@/lib/write/table-keys";

// Which other games and events of one venue get in the way of a game, read from the database the way the write sees
// it (never from a cached schedule). One place for the check of the save and for the warning on the game's card.
// Only the venue record matters: another venue with a similar name is another place.

type Game = typeof games.$inferSelect;
type GameSlot = Pick<Game, "venueId" | "date" | "startTime" | "endTime" | "status" | "periods" | "periodMinutes">;

const NEIGHBOUR_DAYS = 1;

export type GameClash = { kind: "game" | "event"; id: number; title: string; start: { date: string; time: string }; end: { date: string; time: string } };

/** The games and events of the venue around the game's date (a game past midnight and one the evening before count). */
async function neighbours(executor: Executor, slot: GameSlot, exceptGameId: number | null): Promise<VenueBooking[]> {
  const from = addWallClockMinutes({ date: slot.date, time: "00:00" }, -NEIGHBOUR_DAYS * 24 * 60).date;
  const to = addWallClockMinutes({ date: slot.date, time: "00:00" }, NEIGHBOUR_DAYS * 24 * 60).date;
  const gameRows = await executor.select().from(games)
    .where(and(eq(games.venueId, slot.venueId), gte(games.date, from), lte(games.date, to), exceptGameId === null ? undefined : ne(games.id, exceptGameId)));
  // A multi-day event that began earlier still covers the days around the game.
  const eventRows = (await executor.select().from(events).where(eq(events.venueId, slot.venueId)))
    .filter((event) => event.date <= to && (event.endDate ?? event.date) >= from);

  const entryIds = [...new Set(gameRows.flatMap((game) => [game.homeEntryId, game.awayEntryId]).filter((id): id is number => id !== null))];
  const entryRows = entryIds.length === 0 ? [] : await executor.select().from(entries).where(inArray(entries.id, entryIds));
  const championshipRows = entryRows.length === 0 ? [] : await executor.select().from(championships)
    .where(inArray(championships.id, [...new Set(entryRows.map((entry) => entry.championshipId))]));
  const championshipOf = (game: Game) => {
    const entry = entryRows.find((row) => row.id === (game.homeEntryId ?? game.awayEntryId));
    return championshipRows.find((row) => row.id === entry?.championshipId) ?? null;
  };

  return [
    ...gameRows.flatMap((game) => gameBooking(game, championshipOf(game)) ?? []),
    ...eventRows.map(eventBooking),
  ];
}

/** The bookings that clash with the game (a cancelled or postponed game takes no venue time, so it clashes with
 *  nothing), with a readable name each, earliest first. */
export async function findGameClashes(
  executor: Executor,
  game: GameSlot & { id: number | null },
  championship: Pick<typeof championships.$inferSelect, "id" | "periods" | "periodMinutes"> | null,
): Promise<GameClash[]> {
  const planned = gameBooking({ ...game, id: game.id ?? 0 }, championship);
  if (!planned) return [];
  const others = await neighbours(executor, game, game.id);
  const clashing = venueClashes([planned, ...others])
    .flatMap((pair) => (pair.first === planned ? [pair.second] : pair.second === planned ? [pair.first] : []));
  if (clashing.length === 0) return [];

  const gameIds = clashing.filter((booking) => booking.kind === "game").map((booking) => booking.id);
  const eventIds = clashing.filter((booking) => booking.kind === "event").map((booking) => booking.id);
  const lines = gameIds.length === 0 ? [] : await loadGameLines(inArray(games.id, gameIds), executor);
  const eventRows = eventIds.length === 0 ? [] : await executor.select({ id: events.id, title: events.title }).from(events).where(inArray(events.id, eventIds));
  return clashing.map((booking) => {
    const line = lines.find((row) => row.id === booking.id);
    const title = booking.kind === "game" ? `${line?.home ?? ""} – ${line?.away ?? ""}` : eventRows.find((row) => row.id === booking.id)?.title ?? "";
    return { kind: booking.kind, id: booking.id, title, start: booking.start, end: booking.end };
  });
}

/** The other games one of the game's sides has at the same time (teamGameClashes), earliest first. */
export async function findTeamClashes(executor: Executor, game: Game): Promise<GameClash[]> {
  const from = addWallClockMinutes({ date: game.date, time: "00:00" }, -NEIGHBOUR_DAYS * 24 * 60).date;
  const to = addWallClockMinutes({ date: game.date, time: "00:00" }, NEIGHBOUR_DAYS * 24 * 60).date;
  const rows = await executor.select().from(games).where(and(gte(games.date, from), lte(games.date, to)));
  const entryIds = [...new Set(rows.flatMap((row) => [row.homeEntryId, row.awayEntryId]).filter((id): id is number => id !== null))];
  if (entryIds.length === 0) return [];
  const entryRows = await executor.select({ id: entries.id, championshipId: entries.championshipId }).from(entries).where(inArray(entries.id, entryIds));
  const [links, regulations] = await Promise.all([
    executor.select().from(entryTeams).where(inArray(entryTeams.entryId, entryIds)),
    executor.select({ id: championships.id, periods: championships.periods, periodMinutes: championships.periodMinutes }).from(championships)
      .where(inArray(championships.id, [...new Set(entryRows.map((entry) => entry.championshipId))])),
  ]);
  const others = teamGameClashes(rows, entryRows, links, regulations)
    .flatMap((pair) => (pair.first.id === game.id ? [pair.second] : pair.second.id === game.id ? [pair.first] : []));
  if (others.length === 0) return [];
  const lines = await loadGameLines(inArray(games.id, others.map((other) => other.id)), executor);
  return others.map((other) => {
    const line = lines.find((row) => row.id === other.id);
    const championshipId = entryRows.find((entry) => entry.id === (other.homeEntryId ?? other.awayEntryId))?.championshipId;
    const regulation = regulations.find((championship) => championship.id === championshipId) ?? null;
    return {
      kind: "game" as const, id: other.id, title: `${line?.home ?? ""} – ${line?.away ?? ""}`,
      start: { date: other.date, time: other.startTime }, end: gameEnd(other, regulation),
    };
  });
}

/** "Kluba sapulce (09.05.2026 12:30–14:00)": what a clash is, in a message or a warning. */
export function describeClash(clash: GameClash): string {
  const end = clash.end.date === clash.start.date ? clash.end.time : `${formatFullDate(clash.end.date)} ${clash.end.time}`;
  return `${clash.title} (${formatFullDate(clash.start.date)} ${clash.start.time}–${end})`;
}
