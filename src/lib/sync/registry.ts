// Source types the sync knows: the names of their links and where their pages may be fetched from. Pure.
import { parseLffTeamLink } from "@/lib/sync/parsers/lff/link";
import type { Connection, SourceType } from "@/lib/sync/types";

/** Link names of each source type (`source_links.name`); the first one is the one the sync reads. */
export const SOURCE_LINK_NAMES: Readonly<Record<SourceType, readonly string[]>> = {
  lff: ["team", "standings"],
  viola: ["tournament"],
};

const LFF_HOST = /(^|\.)lff\.lv$/i;
const SEASON_PARAM = "season";
/**
 * The only hosts a Viola tournament may be read from: the server fetches the address an admin types, so any other one
 * would let it be pointed anywhere. Taken from the links stored in a production copy of 2026-12-12; before a release,
 * check the list again against the production data.
 */
export const VIOLA_HOSTS: readonly string[] = ["jelgavascempionats.jfcviola.lv"];

/**
 * The link of a Viola tournament: the calendar page of one season with `?season=<N>`. The list of games comes from a
 * request filtered by season, and its answer does not name the season, so the link must carry it. The one check of
 * such a link, for the form and for the sync. null — not such a link.
 */
export function parseViolaTournamentLink(url: string): { origin: string; seasonId: string } | null {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return null;
  }
  if (parsed.protocol !== "https:" || !VIOLA_HOSTS.includes(parsed.host)) return null;
  const seasonId = parsed.searchParams.get(SEASON_PARAM);
  return seasonId !== null && /^\d+$/.test(seasonId) ? { origin: parsed.origin, seasonId } : null;
}

/**
 * Whether a page may be fetched for this connection: LFF pages only from lff.lv, Viola pages only from the host of the
 * connection's own tournament link. Addresses come from the source's pages, so they are checked before every fetch.
 */
export function isAllowedUrl(conn: Pick<Connection, "type" | "links">, url: string): boolean {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return false;
  }
  if (conn.type === "lff") return parsed.protocol === "https:" && LFF_HOST.test(parsed.hostname);
  const tournament = conn.links.tournament === undefined ? null : parseViolaTournamentLink(conn.links.tournament);
  return tournament !== null && parsed.origin === tournament.origin;
}

/**
 * Whether an address from the source may become an opponent's logo (a `photos` row with the external address): only
 * https on the source's own host, the same hosts the sync may fetch from. Anything else is never written, neither by
 * the sync nor by an applied proposal.
 */
export function isAllowedLogoUrl(conn: Pick<Connection, "type" | "links">, url: string): boolean {
  return url.startsWith("https://") && isAllowedUrl(conn, url);
}

/** Whether a stored picture, if it is an external address at all, is on the same host as `url`. */
export function sameOrigin(stored: string | null, url: string): boolean {
  return stored !== null && stored.startsWith("https://") && new URL(stored).origin === new URL(url).origin;
}

/** The link the sync reads for a connection, checked; null when it is missing or not of the expected form. */
export function readableLink(conn: Pick<Connection, "type" | "links">): string | null {
  const url = conn.links[SOURCE_LINK_NAMES[conn.type][0]];
  if (url === undefined) return null;
  if (conn.type === "lff") return parseLffTeamLink(url) === null ? null : url;
  return parseViolaTournamentLink(url) === null ? null : url;
}
