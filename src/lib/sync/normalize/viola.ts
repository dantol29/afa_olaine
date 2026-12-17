// Viola parser results → the sync's observations. Viola has no roster page, no lineups, coaches or referees, and no
// result marks: a game is "normal" or not seen at all. Pure.
import { canonicalJson } from "@/lib/sync/keys";
import { sourceValue, unreadSummary, type ListParseResult, type ParseResult } from "@/lib/sync/parsers/result";
import type { ViolaCalendar, ViolaCalendarRow } from "@/lib/sync/parsers/viola/calendar";
import type { ViolaEventKind, ViolaGame } from "@/lib/sync/parsers/viola/game";
import type { GameEventKind, ObservedGame, ObservedProtocol, ObservedSide, ProtocolRead } from "@/lib/sync/types";

const EVENT_KIND: Record<ViolaEventKind, GameEventKind> = { goal: "goal", yellow: "yellow", red: "red" };

export function normalizeViolaGame(game: ViolaGame): ObservedProtocol {
  return {
    events: game.events.map((event) => ({
      kind: EVENT_KIND[event.kind], side: event.side, minute: event.minute, addedMinutes: null, second: null,
      sequence: event.sequence, player: event.player, secondPlayer: event.secondPlayer,
    })),
    lineups: null, coaches: [], referees: [], attendance: null, extraTime: undefined, decisionText: null,
  };
}

export function violaProtocolRead(result: ParseResult<ViolaGame>): ProtocolRead {
  if (result.kind === "ok") return { kind: "read", protocol: normalizeViolaGame(result.data) };
  if (result.kind === "partial") return { kind: "unread", reason: `partial: ${result.unread.length}` };
  if (result.kind === "notThisPage") return { kind: "unread", reason: "notThisPage" };
  return { kind: "unread", reason: result.reason };
}

function side(team: ViolaCalendarRow["home"], origin: string | null = null): ObservedSide {
  return { name: team.name, externalId: team.teamId, logoUrl: origin === null || team.logoPath === null ? null : `${origin}${team.logoPath}` };
}

export function normalizeViolaRow(row: ViolaCalendarRow, sourceId: number, protocol: ProtocolRead, origin: string): ObservedGame {
  return {
    sourceId, sourceType: "viola", externalId: row.externalId,
    date: row.date, time: row.time, home: side(row.home, origin), away: side(row.away, origin),
    venueText: row.venueText, score: row.score, shootout: null, status: "normal", round: null,
    protocolUrl: row.gameUrl === null ? null : `${origin}${row.gameUrl}`, protocol,
  };
}

/** Every team of the list once, by team number (then name), for the "which one is ours" question. */
export function violaTeams(rows: readonly ViolaCalendarRow[]): ObservedSide[] {
  const teams = new Map<string, ObservedSide>();
  for (const row of rows) {
    for (const team of [row.home, row.away]) {
      const key = team.teamId ?? `name:${team.name}`;
      // The "which one is ours" list needs no pictures.
      if (!teams.has(key)) teams.set(key, side(team));
    }
  }
  return [...teams.values()].sort((a, b) => (a.externalId ?? "").localeCompare(b.externalId ?? "") || a.name.localeCompare(b.name));
}

export type ViolaListReading =
  | { kind: "error"; error: string }
  | { kind: "read"; list: "full" | "partial"; rows: ViolaCalendarRow[]; problems: string[] };

/**
 * The season's games answer: failed or foreign — error; anything lost — partial. A numbered row repeated with every
 * value the same is one row; rows without a number all stay (group.ts asks about identical ones). A game number that
 * comes back with other data keeps its first row and makes the list partial.
 */
export function readViolaList(result: ListParseResult<ViolaCalendar>): ViolaListReading {
  if (result.kind === "failed") return { kind: "error", error: result.reason };
  if (result.kind === "notThisPage") return { kind: "error", error: `notThisPage season ${sourceValue(result.found.seasonId)}≠${result.expected.seasonId ?? "?"}` };
  // An empty season answer is taken for a failed read: it would make every linked game "missing".
  if (result.kind === "noGames") return { kind: "error", error: "saraksts tukšs" };
  const problems: string[] = result.kind === "partial" ? [unreadSummary(result.unread)] : [];
  const seenRows = new Set<string>();
  const seen = new Set<string>();
  let repeated = false;
  const rows = result.data.rows.filter((row) => {
    if (row.externalId === null) return true;
    // What a row says, without its place in the answer.
    const values = canonicalJson({ ...row, sequence: 0 });
    if (seenRows.has(values)) return false;
    seenRows.add(values);
    if (seen.has(row.externalId)) {
      problems.push(`atkārtots numurs ${row.externalId}`);
      repeated = true;
      return false;
    }
    seen.add(row.externalId);
    return true;
  });
  return { kind: "read", list: result.kind === "ok" && !repeated ? "full" : "partial", rows, problems };
}
