// Counts stored records that the stricter saves would refuse, before those checks go out, so the owner can fix them in
// the admin first; and lists where the database still names a Viola host or the test site's address. Reads only.
// The rules are the forms' own (record-checks, sync/registry): no second set of limits lives here.
// The report names records by table and number only, never their texts: it is run on copies of the production data.
import { eventFieldProblems, articleFieldProblems, regulationProblems } from "../../src/lib/record-checks";
import { MAX_EVENT_PLACE_LENGTH, textLength } from "../../src/lib/record-limits";
import { parseViolaTournamentLink, SOURCE_LINK_NAMES } from "../../src/lib/sync/registry";

type Row = Record<string, unknown>;
export type ReadOnlyDatabase = {
  prepare(sql: string): { all(...params: unknown[]): Row[] };
  close(): void;
};

// The installed @types/node (v20) does not declare node:sqlite; Node 24, which the project runs on, has it.
type SqliteModule = { DatabaseSync: new (file: string, options: { readOnly: boolean }) => ReadOnlyDatabase };

/** Opens a database file so that no statement can write to it. */
export function openReadOnly(file: string): ReadOnlyDatabase {
  const { DatabaseSync } = process.getBuiltinModule("node:sqlite") as unknown as SqliteModule;
  return new DatabaseSync(file, { readOnly: true });
}

export type LimitBreach = { table: "articles" | "events" | "venues" | "championships"; id: number; kinds: string[] };
export type ViolaLink = { sourceId: number; linkId: number; name: string; host: string; passes: boolean };
export type HostCount = { place: string; host: string; count: number };
export type AddressPlace = { table: string; column: string; ids: number[]; history: boolean };
export type StoredRecordCounts = {
  limits: LimitBreach[];
  viola: { links: ViolaLink[]; hosts: HostCount[] };
  testAddress: AddressPlace[];
};

/** Tables that record what happened; a hit there is history, not content anyone edits. */
const HISTORY_TABLES = new Set(["audit_log", "sync_runs", "sync_requests"]);

const text = (value: unknown) => (typeof value === "string" ? value : "");
const numberOrNull = (value: unknown) => (typeof value === "number" ? value : value === null ? null : Number(value));

function hostOf(url: string): string {
  try {
    return new URL(url).host;
  } catch {
    return "(not an address)";
  }
}

function limitBreaches(db: ReadOnlyDatabase): LimitBreach[] {
  const breaches: LimitBreach[] = [];
  const add = (table: LimitBreach["table"], id: unknown, kinds: string[]) => {
    if (kinds.length > 0) breaches.push({ table, id: Number(id), kinds });
  };
  for (const row of db.prepare("SELECT id, title, excerpt, date FROM articles ORDER BY id").all()) {
    add("articles", row.id, articleFieldProblems({ title: text(row.title), excerpt: text(row.excerpt), date: text(row.date) }).map((problem) => problem.kind));
  }
  const events = db.prepare(`SELECT e.id, e.title, e.date, e.start_time, e.end_date, e.end_time, v.name AS place
    FROM events e LEFT JOIN venues v ON v.id = e.venue_id ORDER BY e.id`).all();
  for (const row of events) {
    const problems = eventFieldProblems({
      title: text(row.title), date: text(row.date), startTime: text(row.start_time),
      endDate: row.end_date === null ? null : text(row.end_date), endTime: text(row.end_time), location: text(row.place),
    });
    add("events", row.id, problems.map((problem) => problem.kind));
  }
  // A venue's name is checked against the same place limit by the venue and game forms (admin-input/directory.ts).
  for (const row of db.prepare("SELECT id, name FROM venues ORDER BY id").all()) {
    add("venues", row.id, textLength(text(row.name)) > MAX_EVENT_PLACE_LENGTH ? ["place-length"] : []);
  }
  for (const row of db.prepare("SELECT id, periods, period_minutes FROM championships ORDER BY id").all()) {
    add("championships", row.id, regulationProblems(numberOrNull(row.periods), numberOrNull(row.period_minutes)).map((problem) => problem.kind));
  }
  return breaches;
}

function violaLinksAndHosts(db: ReadOnlyDatabase): StoredRecordCounts["viola"] {
  const tournamentNames = new Set<string>(SOURCE_LINK_NAMES.viola);
  const links: ViolaLink[] = db.prepare(`SELECT l.id, l.source_id, l.name, l.url FROM source_links l
    JOIN sources s ON s.id = l.source_id WHERE s.type = 'viola' ORDER BY l.id`).all()
    .filter((row) => tournamentNames.has(text(row.name)))
    .map((row) => ({
      sourceId: Number(row.source_id), linkId: Number(row.id), name: text(row.name), host: hostOf(text(row.url)),
      passes: parseViolaTournamentLink(text(row.url)) !== null,
    }));

  const tally = new Map<string, HostCount>();
  const count = (place: string, host: string) => {
    const key = `${place}\n${host}`;
    const entry = tally.get(key) ?? { place, host, count: 0 };
    entry.count += 1;
    tally.set(key, entry);
  };
  for (const row of db.prepare(`SELECT l.url FROM source_links l JOIN sources s ON s.id = l.source_id WHERE s.type = 'viola'`).all()) {
    count("source_links.url", hostOf(text(row.url)));
  }
  for (const row of db.prepare(`SELECT g.url FROM game_sources g JOIN sources s ON s.id = g.source_id
    WHERE s.type = 'viola' AND g.url IS NOT NULL`).all()) count("game_sources.url", hostOf(text(row.url)));
  for (const row of db.prepare(`SELECT r.host FROM sync_requests r JOIN sources s ON s.id = r.source_id WHERE s.type = 'viola'`).all()) {
    count("sync_requests.host", text(row.host));
  }
  // Opponents' logos taken from a source are external addresses; any external photo address is listed by its host.
  for (const row of db.prepare("SELECT url FROM photos WHERE url NOT LIKE '/%'").all()) count("photos.url (external)", hostOf(text(row.url)));

  const hosts = [...tally.values()].sort((a, b) => a.place.localeCompare(b.place) || a.host.localeCompare(b.host));
  return { links, hosts };
}

function testAddressPlaces(db: ReadOnlyDatabase, testHost: string): AddressPlace[] {
  const needle = testHost.toLowerCase();
  const places: AddressPlace[] = [];
  const tables = db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name").all();
  for (const { name: table } of tables) {
    const columns = db.prepare(`SELECT name FROM pragma_table_info(?)`).all(table).map((column) => text(column.name));
    const hits = new Map<string, number[]>();
    for (const row of db.prepare(`SELECT rowid AS "__rowid", * FROM "${text(table)}"`).all()) {
      for (const column of columns) {
        const value = row[column];
        if (typeof value === "string" && value.toLowerCase().includes(needle)) hits.set(column, [...(hits.get(column) ?? []), Number(row.__rowid)]);
      }
    }
    for (const [column, ids] of hits) places.push({ table: text(table), column, ids, history: HISTORY_TABLES.has(text(table)) });
  }
  return places.sort((a, b) => a.table.localeCompare(b.table) || a.column.localeCompare(b.column));
}

export function countStoredRecords(db: ReadOnlyDatabase, options: { testHost: string }): StoredRecordCounts {
  if (options.testHost.trim() === "") throw new Error("The test site's host is empty.");
  return { limits: limitBreaches(db), viola: violaLinksAndHosts(db), testAddress: testAddressPlaces(db, options.testHost) };
}

/** The report as printed: numbers and record numbers only. */
export function formatCounts(counts: StoredRecordCounts): string {
  const lines: string[] = [];
  const byKind = new Map<string, number>();
  for (const breach of counts.limits) for (const kind of breach.kinds) byKind.set(`${breach.table} ${kind}`, (byKind.get(`${breach.table} ${kind}`) ?? 0) + 1);
  lines.push(`Over the limits: ${counts.limits.length} records`);
  for (const [key, total] of [...byKind].sort()) lines.push(`  ${key}: ${total}`);
  for (const breach of counts.limits) lines.push(`  ${breach.table} ${breach.id}: ${breach.kinds.join(", ")}`);
  const passing = counts.viola.links.filter((link) => link.passes).length;
  lines.push(`Viola tournament links: ${counts.viola.links.length}, pass the rule: ${passing}`);
  for (const link of counts.viola.links) lines.push(`  source ${link.sourceId} link ${link.linkId} (${link.name}): ${link.host} ${link.passes ? "passes" : "REFUSED"}`);
  lines.push("Hosts by place:");
  for (const host of counts.viola.hosts) lines.push(`  ${host.place}: ${host.host} x${host.count}`);
  const content = counts.testAddress.filter((place) => !place.history);
  lines.push(`Test site's address: ${content.reduce((sum, place) => sum + place.ids.length, 0)} in content, `
    + `${counts.testAddress.filter((place) => place.history).reduce((sum, place) => sum + place.ids.length, 0)} in history`);
  for (const place of counts.testAddress) {
    lines.push(`  ${place.history ? "history" : "content"} ${place.table}.${place.column}: ${place.ids.length} (${place.table} ${place.ids.join(", ")})`);
  }
  return lines.join("\n");
}
