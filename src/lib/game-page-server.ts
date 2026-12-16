import "server-only";

import { and, asc, eq, inArray } from "drizzle-orm";

import { db } from "@/db/client";
import {
  championships,
  entries,
  gameEvents,
  gameLineups,
  gameReferees,
  games,
  gameSources,
  gameStaff,
  opponentProtocols,
  opponents,
  players,
  sources,
  staff,
  venues,
} from "@/db/schema";
import { CLUB_CREST } from "@/lib/games-server";
import { playerProfilePath, staffProfilePath } from "@/lib/club-paths";
import { type GameLine, isNamed, type LineupPlayer, pickOpponentProtocol } from "@/lib/game-page";
import { gameOpponentId, usableOpponentProtocol } from "@/lib/opponent-protocol";
import { loadPhotoUrls } from "@/lib/public-team-data";
import { sourceTypeLabel } from "@/lib/source-types";

// The data of one game's page (/speles/[id]). Unlike the lists, this page opens any game the admin links to, a cancelled
// one too (marked). Hidden people are named as they are in the protocol: the page is not linked from the site and
// asks search engines to stay away (owner's decision).

type Side = "home" | "away";

export type GamePageSide = { name: string; logo: string | null };
/** `href`: the profile of one of ours who is shown on the site; absent otherwise. */
export type GamePageStaff = { name: string; role: string | null; href?: string };

export type GamePageData = {
  id: number;
  date: string;
  startTime: string;
  status: "normal" | "technical" | "postponed" | "cancelled";
  round: string | null;
  attendance: number | null;
  championship: { name: string; isFriendly: boolean } | null;
  venue: { name: string; address: string | null };
  home: GamePageSide;
  away: GamePageSide;
  homeScore: number | null;
  awayScore: number | null;
  homePenalties: number | null;
  awayPenalties: number | null;
  lines: GameLine[];
  lineups: Record<Side, LineupPlayer[]>;
  staff: Record<Side, GamePageStaff[]>;
  /** Profiles of our players named in the game, by record; only those shown on the site. */
  playerHrefs: Record<number, string>;
  referees: { name: string; role: string | null }[];
  /** The first source with a protocol address, named by its kind. */
  source: { url: string; label: string } | null;
};

export async function loadGamePage(id: number): Promise<GamePageData | null> {
  if (!Number.isSafeInteger(id) || id < 1) return null;
  const [game] = await db.select().from(games).where(eq(games.id, id));
  if (!game) return null;

  const [venue, eventRows, lineupRows, staffRows, refereeRows, sourceRows] = await Promise.all([
    db.select().from(venues).where(eq(venues.id, game.venueId)).then((rows) => rows[0]),
    db.select().from(gameEvents).where(eq(gameEvents.gameId, id)),
    db
      .select({ row: gameLineups, name: players.name })
      .from(gameLineups)
      .innerJoin(players, eq(players.id, gameLineups.playerId))
      .where(eq(gameLineups.gameId, id)),
    db
      .select({ row: gameStaff, name: staff.name, isVisible: staff.isVisible })
      .from(gameStaff)
      .innerJoin(staff, eq(staff.id, gameStaff.staffId))
      .where(eq(gameStaff.gameId, id))
      .orderBy(asc(gameStaff.id)),
    db.select().from(gameReferees).where(eq(gameReferees.gameId, id)).orderBy(asc(gameReferees.id)),
    db
      .select({ url: gameSources.url, externalId: gameSources.externalId, sourceId: gameSources.sourceId, type: sources.type, data: opponentProtocols.data })
      .from(gameSources)
      .innerJoin(sources, eq(sources.id, gameSources.sourceId))
      .leftJoin(opponentProtocols, eq(opponentProtocols.gameSourceId, gameSources.id))
      .where(eq(gameSources.gameId, id))
      .orderBy(asc(gameSources.id)),
  ]);

  const playerIds = [...new Set(eventRows.flatMap((event) => [event.playerId, event.secondPlayerId]).filter((value): value is number => value !== null))];
  const playerNames = new Map<number, string>();
  if (playerIds.length > 0) {
    for (const row of await db.select({ id: players.id, name: players.name }).from(players).where(inArray(players.id, playerIds))) {
      playerNames.set(row.id, row.name);
    }
  }

  async function sideOf(entryId: number | null, opponentId: number | null): Promise<{ side: GamePageSide; championshipId: number | null }> {
    if (entryId !== null) {
      const [entry] = await db.select().from(entries).where(eq(entries.id, entryId));
      return { side: { name: entry?.name ?? "", logo: CLUB_CREST }, championshipId: entry?.championshipId ?? null };
    }
    const [opponent] = opponentId === null ? [] : await db.select().from(opponents).where(eq(opponents.id, opponentId));
    const logos = await loadPhotoUrls([opponent?.logoPhotoId ?? null]);
    return { side: { name: opponent?.name ?? "", logo: opponent?.logoPhotoId ? logos.get(opponent.logoPhotoId) ?? null : null }, championshipId: null };
  }

  const [home, away] = await Promise.all([sideOf(game.homeEntryId, game.homeOpponentId), sideOf(game.awayEntryId, game.awayOpponentId)]);
  const championshipId = home.championshipId ?? away.championshipId;
  const [championship] = championshipId === null ? [] : await db.select().from(championships).where(eq(championships.id, championshipId));

  const lineups: Record<Side, LineupPlayer[]> = { home: [], away: [] };
  for (const { row, name } of lineupRows) {
    lineups[row.side].push({ playerId: row.playerId, number: row.number, name, isGoalkeeper: row.isGoalkeeper, isCaptain: row.isCaptain, isStarter: row.isStarter });
  }
  const staffBySide: Record<Side, GamePageStaff[]> = { home: [], away: [] };
  for (const { row, name, isVisible } of staffRows) {
    staffBySide[row.side].push({ name, role: row.roleText, ...(isVisible ? { href: staffProfilePath(row.staffId) } : {}) });
  }

  // A hidden person's profile answers "not found", so their name stays plain text.
  const ourIds = [...new Set([...playerIds, ...lineupRows.map(({ row }) => row.playerId)])];
  const shown = ourIds.length > 0
    ? await db.select({ id: players.id }).from(players).where(and(inArray(players.id, ourIds), eq(players.isVisible, true)))
    : [];
  const playerHrefs = Object.fromEntries(shown.map((player) => [player.id, playerProfilePath(player.id)]));

  const lines: GameLine[] = eventRows.map((event) => ({
    id: event.id,
    sequence: event.sequence,
    kind: event.kind,
    side: event.side,
    playerId: event.playerId,
    who: event.playerId === null ? event.playerName : playerNames.get(event.playerId) ?? null,
    secondPlayerId: event.secondPlayerId,
    second: event.secondPlayerId === null ? event.secondPlayerName : playerNames.get(event.secondPlayerId) ?? null,
    minute: event.minute,
    addedMinutes: event.addedMinutes,
  }));

  const opponentId = gameOpponentId(game);
  if (opponentId !== null) {
    const side: Side = game.homeOpponentId !== null ? "home" : "away";
    const copies = sourceRows.flatMap((row) => {
      const data = usableOpponentProtocol(row, { opponentId, externalId: row.externalId, url: row.url });
      return data ? [{ sourceId: row.sourceId, data }] : [];
    });
    const opponent = pickOpponentProtocol(copies, side, lines);
    if (opponent) {
      lineups[side] = opponent.players.map((player) => ({
        playerId: null, number: player.number, name: player.name, isGoalkeeper: player.isGoalkeeper, isCaptain: player.isCaptain, isStarter: player.isStarter,
      }));
      staffBySide[side] = opponent.coaches.filter((coach) => isNamed(coach.name)).map((coach) => ({ name: coach.name, role: coach.role }));
    }
  }

  return {
    id: game.id,
    date: game.date,
    startTime: game.startTime,
    status: game.status,
    round: game.round,
    attendance: game.attendance,
    championship: championship ? { name: championship.name, isFriendly: championship.isFriendly } : null,
    venue: { name: venue?.name ?? "", address: venue?.address?.trim() || null },
    home: home.side,
    away: away.side,
    homeScore: game.homeScore,
    awayScore: game.awayScore,
    homePenalties: game.homePenalties,
    awayPenalties: game.awayPenalties,
    lines,
    lineups,
    staff: staffBySide,
    playerHrefs,
    referees: refereeRows.map((referee) => ({ name: referee.name, role: referee.roleText })),
    source: sourceRows.flatMap((row) => (row.url ? [{ url: row.url, label: sourceTypeLabel(row.type) }] : []))[0] ?? null,
  };
}
