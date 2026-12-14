// Shared result types of the source parsers (LFF, Viola). A parser is a pure function "page text + what the caller
// expects -> result": no network, no database, and it never throws. What it does not understand goes to `unread`
// (data was lost, so the result is `partial`); what it understood but a human should look at goes to `notes`.

/** Text as the source shows it: no-break spaces become spaces, whitespace collapsed and trimmed; letters and case kept. */
export type SourceText = string;
/** 'YYYY-MM-DD' */
export type IsoDate = string;
/** 'HH:MM' */
export type HhMm = string;
export type Side = "home" | "away";
export type Score = { home: number; away: number };

export type ParsePart =
  | "page" | "fixtures" | "roster" | "officials" | "header" | "referees" | "events" | "shootout" | "lineups" | "coaches";
/** `index` is the position of the source row among the rows of its container, headings and separators included. */
export type RowRef = { part: ParsePart; index: number };

export type UnreadCode =
  | "rowWithoutDate" | "rowWithoutClubs" | "unknownEventClass" | "unreadableMinute"
  | "unreadableScore" | "unknownResultMark" | "unreadableBirthDate" | "unknownRow"
  | "unknownLineupMark" | "unknownSeparator"
  /** A paged games list: this page holds only part of the list (detail "more pages: N"). */
  | "morePages";
/** Not understood, data is lost. `detail` is technical (class, selector, count) and never holds a person's name. */
export type Unread = { code: UnreadCode; at: RowRef; detail: string };

export type NoteCode =
  | "noTime" | "noVenue" | "noExternalId" | "duplicateExternalId" | "rowWithoutOurClub"
  | "scoreGoalsMismatch" | "missedPenaltySideUnknown" | "ownGoalScoreConflict"
  | "lineupEventsDisagree" | "protocolDateDiffers" | "roundTextUnsplit" | "noLineups" | "goalWithoutPlayer";
const MAX_SOURCE_VALUE = 40;

/** A value read from a source page, for an error text: short, and without the ";" that separates reasons. */
export function sourceValue(value: string | null): string {
  return value === null ? "?" : value.replace(/[;\s]+/g, " ").slice(0, MAX_SOURCE_VALUE);
}

/** More different codes than this are not listed in a run's error text. */
export const MAX_NAMED_UNREAD_CODES = 5;

/**
 * "2 nenolasīti ieraksti (unknownResultMark, unknownRow)", for the run's error text: how many entries were lost and
 * which kinds. Only the parser's fixed codes go in, each once; never `detail` or anything read from the page.
 */
export function unreadSummary(unread: readonly Unread[]): string {
  const codes = [...new Set(unread.map((entry) => entry.code))].sort();
  const named = codes.slice(0, MAX_NAMED_UNREAD_CODES);
  return `${unread.length} nenolasīti ieraksti (${named.join(", ")}${codes.length > named.length ? ", …" : ""})`;
}

/** Understood, but worth a look. Does not change the result kind. */
export type Note = { code: NoteCode; at?: RowRef; detail?: string };

/** What the caller expected and what the page says: cid, clubId, season... */
export type PageIdentity = Record<string, string | null>;

export type FailReason = "notHtml" | "layoutUnknown" | "emptyListUnconfirmed" | "badInput";

export type ParseResult<T> =
  | { kind: "ok"; data: T; notes: Note[] }
  | { kind: "partial"; data: T; unread: Unread[]; notes: Note[] }
  | { kind: "notThisPage"; expected: PageIdentity; found: PageIdentity }
  | { kind: "failed"; reason: FailReason; detail: string };
/** `noGames` is only returned when the page positively shows an empty list. */
export type ListParseResult<T> = ParseResult<T> | { kind: "noGames"; notes: Note[] };

export type Failed = Extract<ParseResult<never>, { kind: "failed" }>;
export type NotThisPage = Extract<ParseResult<never>, { kind: "notThisPage" }>;

export function failed(reason: FailReason, detail: string): Failed {
  return { kind: "failed", reason, detail };
}

export function notThisPage(expected: PageIdentity, found: PageIdentity): NotThisPage {
  return { kind: "notThisPage", expected, found };
}

/** `ok` when everything was understood, `partial` as soon as one thing was not. */
export function finish<T>(data: T, unread: Unread[], notes: Note[]): ParseResult<T> {
  return unread.length === 0 ? { kind: "ok", data, notes } : { kind: "partial", data, unread, notes };
}

const MAX_ERROR_DETAIL = 120;

/** Runs a parser body and turns any exception into `failed`, so a parser never throws. The detail carries the error
 *  class and message only, never page text. */
export function guard<R>(body: () => R): R | Failed {
  try {
    return body();
  } catch (error) {
    const text = error instanceof Error ? `${error.name}: ${error.message}` : String(error);
    return failed("layoutUnknown", `unexpected error: ${text.slice(0, MAX_ERROR_DETAIL)}`);
  }
}
