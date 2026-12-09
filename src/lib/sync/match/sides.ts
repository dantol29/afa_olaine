// Which of a game's sides is one of our entries and which an opponent. Our entries are recognised by the numbers of
// our own connections and entries, and by their names; an opponent only by its name or a name variant. The opponent's
// club number is never used (the "- 1" and "- 2" teams of one club share it), and the word "Olaine" is never looked at.
// Pure.
import { nameKey } from "@/lib/player-import";
import { parseLffTeamLink } from "@/lib/sync/parsers/lff/link";
import type { Alias, Connection, ObservedSide, SideMatch, SideRef, SyncSnapshot } from "@/lib/sync/types";

export type SideContext = {
  conn: Connection;
  /** Entries of the connection's championship. */
  championshipEntries: SyncSnapshot["entries"];
  /** Every connection of the same championship (enabled or not), the connection itself included. */
  connectionsOfChampionship: Connection[];
  /** Opponents of the championship's sport. */
  opponentsOfSport: SyncSnapshot["opponents"];
  /** All our connections and entries the snapshot holds: for "looks like us" in another championship. */
  allConnections: Connection[];
  allEntries: SyncSnapshot["entries"];
};

/** The club number in a connection's team link (LFF); Viola links name no team. */
export function connectionClubId(conn: Connection): string | null {
  if (conn.type !== "lff" || !conn.links.team) return null;
  return parseLffTeamLink(conn.links.team)?.clubId ?? null;
}

const nameMatches = (key: string, name: string, aliases: readonly Alias[]) =>
  nameKey(name) === key || aliases.some((alias) => alias.kind === "name" && nameKey(alias.value) === key);

const numberMatches = (externalId: string, type: string, aliases: readonly Alias[]) =>
  aliases.some((alias) => alias.kind === "external_id" && alias.sourceType === type && alias.value === externalId);

const sameRef = (a: SideRef, b: SideRef) =>
  a.kind === b.kind && (a.kind === "entry" ? a.entryId === (b as typeof a).entryId : a.opponentId === (b as Extract<SideRef, { kind: "opponent" }>).opponentId);

function byNumber(side: ObservedSide, ctx: SideContext): SideRef | null {
  if (side.externalId === null) return null;
  if (connectionClubId(ctx.conn) === side.externalId) return { kind: "entry", entryId: ctx.conn.entryId };
  const other = ctx.connectionsOfChampionship
    .filter((conn) => conn.sourceId !== ctx.conn.sourceId && connectionClubId(conn) === side.externalId)
    .map((conn) => conn.entryId);
  const entries = ctx.championshipEntries.filter((entry) => numberMatches(side.externalId!, ctx.conn.type, entry.aliases)).map((entry) => entry.id);
  const found = [...new Set([...other, ...entries])];
  return found.length === 1 ? { kind: "entry", entryId: found[0] } : null;
}

function byName(side: ObservedSide, ctx: SideContext): SideRef | "many" | null {
  const key = nameKey(side.name);
  if (key === "") return null;
  const entries = ctx.championshipEntries.filter((entry) => nameMatches(key, entry.name, entry.aliases));
  const opponents = ctx.opponentsOfSport.filter((opponent) => nameMatches(key, opponent.name, opponent.aliases));
  if (entries.length + opponents.length > 1) return "many";
  if (entries.length === 1) return { kind: "entry", entryId: entries[0].id };
  if (opponents.length === 1) return { kind: "opponent", opponentId: opponents[0].id };
  return null;
}

function looksLikeUs(side: ObservedSide, ctx: SideContext): boolean {
  if (side.externalId !== null) {
    if (ctx.allConnections.some((conn) => connectionClubId(conn) === side.externalId)) return true;
    if (ctx.allEntries.some((entry) => entry.championshipId !== ctx.conn.championshipId && numberMatches(side.externalId!, ctx.conn.type, entry.aliases))) return true;
  }
  const key = nameKey(side.name);
  return key !== "" && ctx.allEntries.some((entry) => entry.championshipId !== ctx.conn.championshipId && nameKey(entry.name) === key);
}

export function matchSide(side: ObservedSide, ctx: SideContext): SideMatch {
  const number = byNumber(side, ctx);
  const name = byName(side, ctx);
  if (number && name && name !== "many" && !sameRef(number, name)) return { kind: "conflict", byName: name, byNumber: number };
  if (number) return number;
  if (name && name !== "many") return name;
  if (looksLikeUs(side, ctx)) return { kind: "looksLikeUs" };
  return { kind: "unknown" };
}

/** The side context of one connection from the snapshot. */
export function sideContext(conn: Connection, snapshot: SyncSnapshot): SideContext {
  return {
    conn,
    championshipEntries: snapshot.entries.filter((entry) => entry.championshipId === conn.championshipId),
    connectionsOfChampionship: snapshot.connections.filter((other) => other.championshipId === conn.championshipId),
    opponentsOfSport: snapshot.opponents.filter((opponent) => opponent.sportId === conn.sportId),
    allConnections: snapshot.connections,
    allEntries: snapshot.entries,
  };
}
