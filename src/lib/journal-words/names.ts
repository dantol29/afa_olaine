// What a record is called, from its data and the records it points to: "AFA Olaine — FK Paraugciems, 09.05.2026", not
// «№ 3». Pure: the records come from lookup.ts (or from a test).
import { getTableColumns } from "drizzle-orm";
import { getTableConfig } from "drizzle-orm/sqlite-core";

import { teamWithSport } from "@/lib/club-labels";
import { formatFullDate } from "@/lib/date-display";
import { EVENT_KIND_LABELS } from "@/lib/protocol-form";
import { sourceTypeLabel } from "@/lib/source-types";
import { keyColumns, SCHEMA_TABLES, type Snapshot, tableName } from "@/lib/write/table-keys";

import { SOURCE_LINK_OPTIONS, TABLE_WORDS } from "./dictionary";

export type RecordRef = { table: string; key: string };

/** The last known data of records, by `refId`. */
export type Records = ReadonlyMap<string, Snapshot>;

export const refId = ({ table, key }: RecordRef) => `${table}:${key}`;

export const TABLES_BY_NAME = new Map(SCHEMA_TABLES.map((table) => [tableName(table), table]));

/** Table → column → the table that column's number belongs to, from the schema's foreign keys. */
const TARGETS = new Map(SCHEMA_TABLES.map((table) => [
  tableName(table),
  new Map(getTableConfig(table).foreignKeys.map((foreignKey) => {
    const reference = foreignKey.reference();
    return [reference.columns[0].name, tableName(reference.foreignTable as typeof table)] as const;
  })),
]));

export function targetTable(table: string, column: string): string | undefined {
  return TARGETS.get(table)?.get(column);
}

/** The record a column of a snapshot points to; undefined when it is empty or not a reference. */
export function refOf(table: string, column: string, value: unknown): RecordRef | undefined {
  const target = targetTable(table, column);
  if (!target || (typeof value !== "number" && typeof value !== "string") || value === "") return undefined;
  return { table: target, key: String(value) };
}

/** A column's default as the schema declares it, in snapshot form; undefined without one. */
export function columnDefault(table: string, column: string): unknown {
  const definition = TABLES_BY_NAME.get(table);
  if (!definition) return undefined;
  return Object.values(getTableColumns(definition)).find((candidate) => candidate.name === column)?.default;
}

/** The columns a pair key like "12:4" holds; null for a table keyed by its own number. */
export function pairKeyData(table: string, key: string): Snapshot | null {
  const definition = TABLES_BY_NAME.get(table);
  if (!definition) return null;
  const columns = keyColumns(definition);
  if (columns.length < 2) return null;
  const values = key.split(":");
  return Object.fromEntries(columns.map(({ column }, index) => [column.name, Number(values[index])]));
}

/** The columns of a table whose records its name is made of. */
const NAMED_BY: Readonly<Record<string, readonly string[]>> = {
  teams: ["sport_id"],
  seasons: ["sport_id"],
  championships: ["season_id"],
  // Not part of an entry's name: a new or deleted game is read by its championship, known only through the entry.
  entries: ["championship_id"],
  sources: ["entry_id"],
  games: ["home_entry_id", "home_opponent_id", "away_entry_id", "away_opponent_id"],
  team_rosters: ["player_id", "team_id", "season_id"],
  staff_positions: ["staff_id", "team_id"],
  entry_teams: ["entry_id", "team_id"],
  entry_rosters: ["entry_id", "player_id"],
  source_links: ["source_id"],
  game_sources: ["game_id", "source_id"],
  game_events: ["game_id", "player_id"],
  game_lineups: ["game_id", "player_id"],
  game_staff: ["game_id", "staff_id"],
  game_referees: ["game_id"],
  player_aliases: ["player_id"],
  staff_aliases: ["staff_id"],
  venue_aliases: ["venue_id"],
  opponent_aliases: ["opponent_id"],
  entry_aliases: ["entry_id"],
  event_photos: ["event_id", "photo_id"],
  article_photos: ["article_id", "photo_id"],
  club_page_photos: ["club_page_id", "photo_id"],
  home_photos: ["photo_id"],
  article_teams: ["article_id", "team_id"],
  event_teams: ["event_id", "team_id"],
  club_page_actions: ["club_page_id"],
  poll_options: ["poll_id"],
};

/** The records needed to name this one. */
export function namingRefs(table: string, data: Snapshot): RecordRef[] {
  return (NAMED_BY[table] ?? []).flatMap((column) => refOf(table, column, data[column]) ?? []);
}

export const unknownName = (key: string) => `ieraksts № ${key}`;

const str = (value: unknown): string | null => (typeof value === "string" && value !== "" ? value : null);
const fileName = (url: string) => url.slice(url.lastIndexOf("/") + 1) || url;
const quoted = (value: string | null) => (value === null ? null : `„${value}”`);

/** The name of the record a column points to; null when the column is empty. */
export function referencedName(records: Records, table: string, data: Snapshot, column: string): string | null {
  const ref = refOf(table, column, data[column]);
  return ref ? recordName(records, ref) : null;
}

/** "home" / "away" of a game, as the name of the entry or opponent playing there. */
export function sideName(records: Records, game: Snapshot | undefined, side: unknown): string | null {
  if (!game || (side !== "home" && side !== "away")) return null;
  return referencedName(records, "games", game, `${side}_entry_id`) ?? referencedName(records, "games", game, `${side}_opponent_id`);
}

/** The name from the record's own data; null for a record that has none (settings, a record with no known data). */
export function nameFrom(records: Records, table: string, data: Snapshot): string | null {
  const related = (column: string) => referencedName(records, table, data, column);
  switch (table) {
    case "games": {
      const home = sideName(records, data, "home");
      const away = sideName(records, data, "away");
      const day = str(data.date);
      if (!home && !away && !day) return null;
      return [`${home ?? "?"} — ${away ?? "?"}`, day && formatFullDate(day)].filter(Boolean).join(", ");
    }
    case "teams": {
      const name = str(data.name);
      const sport = related("sport_id");
      return name && sport ? teamWithSport(name, sport) : name;
    }
    case "sources": {
      const type = str(data.type);
      return type && [sourceTypeLabel(type), related("entry_id")].filter(Boolean).join(" · ");
    }
    case "photos": return str(data.url) && fileName(String(data.url));
    case "articles": case "events": case "club_pages": return quoted(str(data.title));
    case "partners": return quoted(str(data.name));
    case "polls": return quoted(str(data.question));
    default: return str(data.name);
  }
}

export function recordName(records: Records, ref: RecordRef): string {
  const data = records.get(refId(ref)) ?? pairKeyData(ref.table, ref.key);
  return (data && nameFrom(records, ref.table, data)) || unknownName(ref.key);
}

/** Names unique only within their parent: a heading adds it, as every championship has its own "AFA Olaine". */
const QUALIFIED_BY: Readonly<Record<string, string>> = { seasons: "sport_id", championships: "season_id", entries: "championship_id" };

function qualifiedName(records: Records, ref: RecordRef): string {
  const name = recordName(records, ref);
  const column = QUALIFIED_BY[ref.table];
  const data = records.get(refId(ref));
  const parent = column && data ? referencedName(records, ref.table, data, column) : null;
  return parent ? `${name} (${parent})` : name;
}

export type Segment = {
  text: string;
  /** The record the words name, so its own card can leave them out. */
  ref?: RecordRef;
};

export type Heading = { name: Segment | null; context: Segment[] };

/** Parts named by their own words, then by their owner. */
const OWN_WORDS_PARTS: Readonly<Record<string, { owner: string | null; name: (records: Records, data: Snapshot) => string | null }>> = {
  source_links: { owner: "source_id", name: (_, data) => SOURCE_LINK_OPTIONS[String(data.name)] ?? str(data.name) },
  game_referees: { owner: "game_id", name: (_, data) => str(data.name) },
  club_page_actions: { owner: "club_page_id", name: (_, data) => quoted(str(data.label)) },
  poll_options: { owner: "poll_id", name: (_, data) => quoted(str(data.label)) },
  player_aliases: { owner: "player_id", name: (_, data) => quoted(str(data.value)) },
  staff_aliases: { owner: "staff_id", name: (_, data) => quoted(str(data.value)) },
  venue_aliases: { owner: "venue_id", name: (_, data) => quoted(str(data.value)) },
  opponent_aliases: { owner: "opponent_id", name: (_, data) => quoted(str(data.value)) },
  entry_aliases: { owner: "entry_id", name: (_, data) => quoted(str(data.value)) },
  event_photos: { owner: "event_id", name: (records, data) => str(data.caption) ?? referencedName(records, "event_photos", data, "photo_id") },
  article_photos: { owner: "article_id", name: (records, data) => str(data.caption) ?? referencedName(records, "article_photos", data, "photo_id") },
  club_page_photos: { owner: "club_page_id", name: (records, data) => str(data.caption) ?? referencedName(records, "club_page_photos", data, "photo_id") },
  home_photos: { owner: null, name: (records, data) => str(data.caption) ?? referencedName(records, "home_photos", data, "photo_id") },
};

/** Whose row it is (`name`) and where it belongs (`context`). */
export function headingOf(records: Records, ref: RecordRef, data: Snapshot): Heading {
  const { table } = ref;
  const segment = (column: string): Segment | null => {
    const target = refOf(table, column, data[column]);
    return target ? { text: qualifiedName(records, target), ref: target } : null;
  };
  const own = (value: string | null): Segment | null => (value ? { text: value, ref } : null);
  const heading = (name: Segment | null, ...context: (Segment | null)[]): Heading => ({
    name, context: context.filter((part): part is Segment => part !== null),
  });

  if (table === "site_settings") return heading(null);
  if (!TABLE_WORDS[table]?.isPart) {
    const name = nameFrom(records, table, data);
    // The table's name stands before it, so the number needs no word of its own.
    if (!name) return heading(own(`№ ${ref.key}`));
    return heading(own(QUALIFIED_BY[table] ? qualifiedName(records, ref) : name));
  }
  switch (table) {
    case "team_rosters": {
      // The team already says the sport, so the season goes without it.
      const season = refOf(table, "season_id", data.season_id);
      return heading(segment("player_id"), segment("team_id"), season ? { text: `sezona ${recordName(records, season)}`, ref: season } : null);
    }
    case "entry_rosters": return heading(segment("player_id"), segment("entry_id"));
    case "staff_positions": return heading(segment("staff_id"), segment("team_id") ?? (data.team_id === null ? { text: "Klubs" } : null));
    case "entry_teams": return heading(segment("team_id"), segment("entry_id"));
    case "article_teams": return heading(segment("team_id"), segment("article_id"));
    case "event_teams": return heading(segment("team_id"), segment("event_id"));
    case "sources": return heading(own(str(data.type) && sourceTypeLabel(String(data.type))), segment("entry_id"));
    case "game_lineups": return heading(segment("player_id"), segment("game_id"));
    case "game_staff": return heading(segment("staff_id"), segment("game_id"));
    case "game_sources": return heading(segment("source_id"), segment("game_id"));
    case "game_events": {
      const kind = EVENT_KIND_LABELS[String(data.kind)];
      const time = eventTime(data);
      const player = segment("player_id") ?? (str(data.player_name) ? { text: String(data.player_name) } : null);
      return heading(player, kind ? { text: time ? `${kind} ${time}` : kind } : null, segment("game_id"));
    }
    default: {
      const part = OWN_WORDS_PARTS[table];
      return heading(own(part?.name(records, data) ?? null), part?.owner ? segment(part.owner) : null);
    }
  }
}

/** "90+3'", "12:05'"; null when the protocol gives no time. */
export function eventTime(data: Snapshot): string | null {
  if (typeof data.minute !== "number") return null;
  const added = typeof data.added_minutes === "number" && data.added_minutes > 0 ? `+${data.added_minutes}` : "";
  const seconds = typeof data.second === "number" ? `:${String(data.second).padStart(2, "0")}` : "";
  return `${data.minute}${seconds}${added}'`;
}
