// "Kopēt" in an admin list opens the new-record form with `?kopija=<id>`, filled from that record.
import { firstSearchParam, type SearchParamValue } from "@/lib/url-state";

export const COPY_PARAM = "kopija";

/** The record id to copy from, or null when the param is missing or not a plain positive integer. */
export function copySourceId(query: Record<string, SearchParamValue>): number | null {
  const value = firstSearchParam(query[COPY_PARAM]);
  return value && /^[1-9]\d*$/.test(value) ? Number(value) : null;
}

/** Link to the new-record form of an admin section, filled from one of its records. */
export function copyHref(section: "events" | "speles", id: number): string {
  return `/admin/${section}/new?${COPY_PARAM}=${id}`;
}

/** The calendar key of the game a form is editing, so its own booking is not shown beside what the form holds. A copy
 *  edits no game: the original stands in the venue's load and the week like any other. */
export function savedGameKey(game: { id: number } | undefined): string | undefined {
  return game ? `game-${game.id}` : undefined;
}

type CopiedGameFields = {
  status: string; endTime: string; homeScore: number | null; awayScore: number | null; extraTime: boolean;
  homePenalties: number | null; awayPenalties: number | null; attendance: number | null;
};

/** A game's header as its copy starts: who, where, when and the format are kept; what happened in the game is not.
 *  The protocol, line-ups, staff, referees and sources are not part of the header, so a copy never has them. */
export function copiedGameValues<T extends CopiedGameFields>(values: T): T {
  return {
    ...values,
    status: "normal", endTime: "", homeScore: null, awayScore: null, extraTime: false, homePenalties: null, awayPenalties: null,
    attendance: null,
  };
}
