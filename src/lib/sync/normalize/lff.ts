// LFF parser results → the sync's observations. Also decides whether the games list of a team was read whole: every
// page of a paged list must be read, and nothing but the paging marker and known result marks may stay unread. Pure.
import { foldForSearch } from "@/lib/admin-suggestions";
import { POSITION_GROUPS } from "@/lib/player-positions";
import { canonicalJson } from "@/lib/sync/keys";
import type { LffEvent, LffEventKind, LffProtocol } from "@/lib/sync/parsers/lff/protocol";
import type { LffFixture, LffFixturesPage } from "@/lib/sync/parsers/lff/fixtures";
import type { LffRoster } from "@/lib/sync/parsers/lff/roster";
import { sourceValue, unreadSummary, type ListParseResult, type ParseResult, type Unread } from "@/lib/sync/parsers/result";
import type {
  GameEventKind, ObservedEvent, ObservedGame, ObservedProtocol, ObservedRosterRow, ObservedSide, ProtocolRead,
} from "@/lib/sync/types";

/**
 * Result marks LFF writes instead of a score that the sync understands. Not yet seen on a real page (only on invented
 * ones): check the real spelling when one appears. Compared case-insensitively, without diacritics.
 */
export const KNOWN_RESULT_MARKS: Readonly<Record<string, "postponed" | "technical">> = {
  "Pārcelts": "postponed",
  "tehn.": "technical",
};
const MARK_STATUS = new Map(Object.entries(KNOWN_RESULT_MARKS).map(([mark, status]) => [foldForSearch(mark), status]));

/** The status the marks of one row give; null when a mark is unknown or the marks disagree. No marks — "normal". */
export function statusFromMarks(marks: readonly string[]): ObservedGame["status"] | null {
  const statuses = new Set(marks.map((mark) => MARK_STATUS.get(foldForSearch(mark)) ?? null));
  if (statuses.size === 0) return "normal";
  if (statuses.has(null) || statuses.size > 1) return null;
  return [...statuses][0]!;
}

// The parser's own wording for a mark it did not understand, and the page count it writes with the `morePages` code.
const MARK_DETAIL = /^mark of \d+ characters$/;
const MORE_PAGES_DETAIL = /^more pages: (\d+)$/;

function isKnownMarkUnread(unread: Unread, fixtures: readonly LffFixture[]): boolean {
  if (unread.code !== "unknownResultMark" || !MARK_DETAIL.test(unread.detail)) return false;
  const fixture = fixtures.find((row) => row.sequence === unread.at.index);
  return fixture !== undefined && statusFromMarks(fixture.resultMarks) !== null;
}

function morePagesOf(unread: Unread): number | null {
  if (unread.code !== "morePages" || unread.at.part !== "fixtures") return null;
  const match = unread.detail.match(MORE_PAGES_DETAIL);
  return match ? Number(match[1]) : null;
}

type ReadPage = Exclude<ListParseResult<LffFixturesPage>, { kind: "failed" | "notThisPage" | "noGames" }>;

export type LffListReading =
  | { kind: "error"; error: string }
  | { kind: "read"; list: "full" | "partial"; fixtures: LffFixture[]; problems: string[] };

/**
 * The games list of one connection from its first page and the other pages (in the order of `otherPages`). Any page
 * that failed or is another team's page makes the whole read an error. The list is full only when every page was read
 * and nothing but the paging marker and known result marks stayed unread. A numbered row repeated with every value the
 * same is one row; rows without a number all stay (group.ts asks about identical ones). The list is partial when a whole page is given again (in place of another one), or a game number comes back
 * with other data (the first row is kept).
 */
export function readLffList(
  first: ListParseResult<LffFixturesPage>,
  others: readonly ListParseResult<LffFixturesPage>[],
): LffListReading {
  const pages: ReadPage[] = [];
  for (const [index, page] of [first, ...others].entries()) {
    if (page.kind === "failed") return { kind: "error", error: `lapa ${index + 1}: ${page.reason}` };
    if (page.kind === "notThisPage") {
      return { kind: "error", error: `lapa ${index + 1}: notThisPage cid ${sourceValue(page.found.cid)}≠${page.expected.cid ?? "?"}` };
    }
    // A page with no games is taken for a failed read: an empty list would make every linked game "missing".
    if (page.kind === "noGames") return { kind: "error", error: `lapa ${index + 1}: saraksts tukšs` };
    pages.push(page);
  }
  const firstPage = pages[0];
  const problems: string[] = [];
  let full = true;
  const otherPages = firstPage.data.otherPages;
  if (others.length !== otherPages.length) {
    full = false;
    problems.push(`lapas ${others.length + 1} no ${otherPages.length + 1}`);
  }
  const fixtures: LffFixture[] = [];
  // What a row says, without its place on the page.
  const valuesOf = (fixture: LffFixture) => canonicalJson({ ...fixture, sequence: 0 });
  const seenPages = new Set<string>();
  const seenRows = new Set<string>();
  const numbers = new Set<string>();
  for (const [index, page] of pages.entries()) {
    const unread = page.kind === "partial" ? page.unread : [];
    const rest = unread.filter((entry) => !isKnownMarkUnread(entry, page.data.fixtures));
    const paging = rest.map(morePagesOf).filter((count): count is number => count !== null);
    const other = rest.filter((entry) => morePagesOf(entry) === null);
    // Every page of a paged list shows the paging block, so each one carries exactly one marker.
    if (otherPages.length > 0 && (paging.length !== 1 || paging[0] !== otherPages.length)) {
      full = false;
      problems.push(`lapa ${index + 1}: lapošana ${paging.join(",") || "nav"}`);
    } else if (otherPages.length === 0 && paging.length > 0) {
      full = false;
      problems.push(`lapa ${index + 1}: vēl ${paging[0]} lapas bez saitēm`);
    }
    if (other.length > 0) {
      full = false;
      problems.push(`lapa ${index + 1}: ${unreadSummary(other)}`);
    }
    const rows = page.data.fixtures.map(valuesOf);
    const pageValues = canonicalJson([...rows].sort());
    if (rows.length > 0 && seenPages.has(pageValues)) {
      full = false;
      problems.push(`lapa ${index + 1}: atkārtota cita lapa`);
      continue;
    }
    seenPages.add(pageValues);
    for (const [at, fixture] of page.data.fixtures.entries()) {
      if (fixture.externalId !== null) {
        if (seenRows.has(rows[at])) continue;
        seenRows.add(rows[at]);
        if (numbers.has(fixture.externalId)) {
          full = false;
          problems.push(`atkārtots numurs ${fixture.externalId}`);
          continue;
        }
        numbers.add(fixture.externalId);
      }
      fixtures.push(fixture);
    }
  }
  return { kind: "read", list: full ? "full" : "partial", fixtures, problems };
}

const EVENT_KIND: Record<Exclude<LffEventKind, "penaltyGoal">, GameEventKind> = {
  goal: "goal", ownGoal: "own_goal", missedPenalty: "missed_penalty", yellow: "yellow",
  secondYellow: "second_yellow", red: "red", substitution: "substitution",
};
const TEN_METRE_PENALTY = "10m";

function eventKind(event: LffEvent): GameEventKind {
  if (event.kind === "penaltyGoal") return event.penaltyDistanceText === TEN_METRE_PENALTY ? "penalty_goal_10m" : "penalty_goal";
  return EVENT_KIND[event.kind];
}

/** The protocol page as the plan sees it: our tables' event kinds; an own goal is already on the side it counts for. */
export function normalizeLffProtocol(protocol: LffProtocol): ObservedProtocol {
  return {
    events: protocol.events === null ? null : protocol.events.map((event): ObservedEvent => ({
      kind: eventKind(event), side: event.side, minute: event.minute, addedMinutes: event.addedMinutes,
      second: event.seconds, sequence: event.sequence, player: event.player, secondPlayer: event.secondPlayer,
    })),
    lineups: protocol.lineups === null ? null : [
      ...protocol.lineups.home.map((row) => ({ ...row, side: "home" as const })),
      ...protocol.lineups.away.map((row) => ({ ...row, side: "away" as const })),
    ].map((row) => ({
      side: row.side, sequence: row.sequence, number: row.number, person: row.person,
      isStarter: row.isStarter, isCaptain: row.isCaptain, isGoalkeeper: row.isGoalkeeper,
    })),
    coaches: [
      ...protocol.coaches.home.map((coach) => ({ ...coach, side: "home" as const })),
      ...protocol.coaches.away.map((coach) => ({ ...coach, side: "away" as const })),
    ],
    referees: protocol.referees.map((referee) => ({ sequence: referee.sequence, name: referee.name, roleText: referee.roleText })),
    attendance: protocol.attendance,
    extraTime: protocol.extraTime,
    decisionText: protocol.decisionText,
  };
}

/** A protocol page result: only a page read without loss counts as read; anything else is "unread" for this run. */
export function lffProtocolRead(result: ParseResult<LffProtocol>): ProtocolRead {
  if (result.kind === "ok") return { kind: "read", protocol: normalizeLffProtocol(result.data) };
  if (result.kind === "partial") return { kind: "unread", reason: `partial: ${result.unread.length}` };
  if (result.kind === "notThisPage") return { kind: "unread", reason: "notThisPage" };
  return { kind: "unread", reason: result.reason };
}

function side(club: LffFixture["home"]): ObservedSide {
  return { name: club.name, externalId: club.clubId, logoUrl: club.logoUrl };
}

/** A list row with no marks whose protocol page holds only a committee decision is an awarded result: «technical». */
export function statusWithDecision(status: ObservedGame["status"], protocol: ObservedProtocol | null): ObservedGame["status"] {
  return status === "normal" && protocol?.decisionText ? "technical" : status;
}

/** One row of the games list. Unknown marks give no status (the list is partial and says so). */
export function normalizeLffFixture(fixture: LffFixture, sourceId: number, protocol: ProtocolRead): ObservedGame {
  const read = protocol.kind === "read" ? protocol.protocol : null;
  return {
    sourceId, sourceType: "lff", externalId: fixture.externalId,
    date: fixture.date, time: fixture.time, home: side(fixture.home), away: side(fixture.away),
    venueText: fixture.venueText, score: fixture.score, shootout: fixture.shootoutScore,
    status: statusWithDecision(statusFromMarks(fixture.resultMarks), read),
    round: fixture.roundText, protocolUrl: fixture.protocolUrl, protocol: read ? { kind: "read", protocol: read } : protocol,
  };
}

const POSITION_BY_GROUP = new Map(POSITION_GROUPS.flatMap((group) => [
  [foldForSearch(group.label), group.position], [foldForSearch(group.position), group.position],
]));

/** The roster tab: the group heading becomes one of the club's positions, or null when it is none of them. */
export function normalizeLffRoster(roster: LffRoster): ObservedRosterRow[] {
  return roster.players.map((player) => ({
    sequence: player.sequence, personId: player.personId, name: player.name, birthDate: player.birthDate,
    position: player.positionGroupText === null ? null : POSITION_BY_GROUP.get(foldForSearch(player.positionGroupText)) ?? null,
  }));
}

/** The roster of a team page read: complete only when nothing was lost; a failed or foreign page gives no roster. */
export function lffRosterRead(result: ParseResult<LffRoster>): { complete: boolean; rows: ObservedRosterRow[] } | null {
  if (result.kind === "ok") return { complete: true, rows: normalizeLffRoster(result.data) };
  if (result.kind === "partial") return { complete: false, rows: normalizeLffRoster(result.data) };
  return null;
}
