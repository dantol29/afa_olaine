// "Samainīt saimniekus un viesus" turns a stored game round. The next run turns the source's rows to the stored
// orientation (group.ts `flipObservation`), so what the sync remembers about this game must be turned the same way, or
// it would ask the answered questions again and offer the rejected values anew. Pure: the caller reads and writes.
import { canonicalJson } from "@/lib/sync/keys";
import { questionHash, type RowContent } from "@/lib/sync/solve/protocol";
import type { Side } from "@/lib/sync/types";

const other = (side: Side): Side => (side === "home" ? "away" : "home");
const isSide = (value: unknown): value is Side => value === "home" || value === "away";

/** Pairs of fields that trade places: a score `{home, away}`, and a game row's columns. */
const PAIRS = [["home", "away"], ["homeScore", "awayScore"], ["homePenalties", "awayPenalties"]] as const;

/** A stored question or proposal value as it reads with the game turned round, at any depth. */
export function turnSides(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(turnSides);
  if (value === null || typeof value !== "object") return value;
  const turned: Record<string, unknown> = Object.fromEntries(Object.entries(value).map(([key, item]) => [key, turnSides(item)]));
  for (const [home, away] of PAIRS) {
    if (home in turned && away in turned) [turned[home], turned[away]] = [turned[away], turned[home]];
  }
  if (isSide(turned.side)) turned.side = other(turned.side);
  // A question inside a protocol proposal names its row by a hash of the content, which holds the side.
  const { occurrence, content } = turned as { occurrence?: Record<string, unknown>; content?: RowContent };
  if (occurrence && content) turned.occurrence = { ...occurrence, hash: questionHash(content) };
  return turned;
}

const WHO_KEY = /^(who:game:\d+)\|(event|lineup|staff)\|(main|second)\|(home|away|none)\|([^|]+)\|(\d+)$/;

/**
 * The key of a "who is it?" question after the turn: its side and the content hash change, the occurrence number stays
 * (all rows turn together). Other keys name no side. `turnedAfter`: the question's "after", already turned.
 */
export function turnSubjectKey(subjectKey: string, turnedAfter: unknown): string {
  const match = WHO_KEY.exec(subjectKey);
  const content = (turnedAfter as { content?: RowContent } | null)?.content;
  if (!match || !content) return subjectKey;
  const [, prefix, rowKind, role, side, , n] = match;
  return [prefix, rowKind, role, isSide(side) ? other(side) : side, questionHash(content), n].join("|");
}

/** The kinds whose rows of every status are read by later runs (the stored answers). */
const ANSWER_KINDS = new Set(["unknown_person", "side_unknown"]);
/** Kept as they are: "the game is gone" quotes the row as it was, "read again" names no side. */
const UNTURNED_KINDS = new Set(["game_missing", "reread"]);

type StoredRow = { kind: string; status: string; subjectKey: string; beforeJson: string | null; afterJson: string | null };

const turnJson = (text: string | null) => (text === null ? null : canonicalJson(turnSides(JSON.parse(text))));

/** The row's turned columns, or null when later runs do not read this one (history) or it holds no side. */
export function turnedProposal(row: StoredRow): Pick<StoredRow, "subjectKey" | "beforeJson" | "afterJson"> | null {
  if (UNTURNED_KINDS.has(row.kind)) return null;
  if (!ANSWER_KINDS.has(row.kind) && row.status !== "open" && row.status !== "rejected") return null;
  const beforeJson = turnJson(row.beforeJson);
  const afterJson = turnJson(row.afterJson);
  const subjectKey = turnSubjectKey(row.subjectKey, afterJson === null ? null : JSON.parse(afterJson));
  if (subjectKey === row.subjectKey && beforeJson === row.beforeJson && afterJson === row.afterJson) return null;
  return { subjectKey, beforeJson, afterJson };
}
