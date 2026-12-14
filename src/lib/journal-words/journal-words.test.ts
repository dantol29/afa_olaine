import assert from "node:assert/strict";
import { before, describe, test } from "node:test";

import { eq, getTableColumns } from "drizzle-orm";
import { getTableConfig } from "drizzle-orm/sqlite-core";

import * as schema from "@/db/schema";
import { CLICK_TABLES, withWrite } from "@/lib/write/audit-write";
import { SERVICE_TABLES } from "@/lib/write/service-write";
import { type Executor, SCHEMA_TABLES, tableName } from "@/lib/write/table-keys";

import { applySchema, db, TEST_ADMIN_ID, insertTestAdmin } from "../../../test/db";
import { type Dataset, insertDataset } from "../../../test/dataset";
import { headline, type JournalChange, type JournalEntry, lineText } from "./describe";
import { CLICK_WORDS, journalTableLabel, MIGRATION_TABLE, TABLE_WORDS } from "./dictionary";
import { loadJournalEntries } from "./lookup";

// The journal in plain words: nothing the journal can hold is left without a word, and rows written by the real write
// layer read with names instead of numbers. All names are invented (test/dataset.ts).

/** Tables that never get a journal row: the journal itself and the service tables. */
const UNLOGGED = new Set([tableName(schema.auditLog), ...SERVICE_TABLES.map(tableName)]);
const LOGGED = SCHEMA_TABLES.filter((table) => !UNLOGGED.has(tableName(table)));

describe("the dictionary covers the schema", () => {
  test("every table the journal can hold has words, and no other table does", () => {
    assert.deepEqual(Object.keys(TABLE_WORDS).sort(), LOGGED.map(tableName).sort());
  });

  test("every table a click is journaled on has its words", () => {
    assert.deepEqual(Object.keys(CLICK_WORDS).sort(), CLICK_TABLES.map(tableName).sort());
    assert.deepEqual(CLICK_TABLES.map((table) => journalTableLabel(tableName(table))), ["Ieteikums", "Ielāde", "Dzēstā spēle"]);
  });

  test("every column has a label or is marked hidden, and no listed column is gone from the schema", () => {
    for (const table of LOGGED) {
      const name = tableName(table);
      assert.deepEqual(
        Object.keys(TABLE_WORDS[name]?.fields ?? {}).sort(),
        getTableConfig(table).columns.map((column) => column.name).sort(),
        name,
      );
    }
  });

  test("references are shown by name and fixed lists in words", () => {
    for (const table of LOGGED) {
      const name = tableName(table);
      const references = new Set(getTableConfig(table).foreignKeys.map((foreignKey) => foreignKey.reference().columns[0].name));
      for (const column of Object.values(getTableColumns(table))) {
        const field = TABLE_WORDS[name].fields[column.name];
        if (field === "hidden") continue;
        if (references.has(column.name)) assert.ok(field.format === "ref" || field.format === "photo", `${name}.${column.name}`);
        for (const value of column.enumValues ?? []) assert.ok(field.options?.[value], `${name}.${column.name} = ${value}`);
      }
    }
  });
});

let data: Dataset;
const admin = { actor: "admin" as const, userId: TEST_ADMIN_ID, afterCommit: () => {} };

async function lastId(): Promise<number> {
  const rows = await db.select({ id: schema.auditLog.id }).from(schema.auditLog);
  return Math.max(0, ...rows.map((row) => row.id));
}

/** Runs a write and returns the journal rows it made, oldest first. */
async function journalOf(work: Parameters<typeof withWrite>[1]): Promise<JournalChange[]> {
  const from = await lastId();
  await withWrite(admin, work);
  const rows = await db.select().from(schema.auditLog);
  return rows.filter((row) => row.id > from).map((row) => ({
    id: row.id, table: row.tableName, recordKey: row.recordKey, action: row.action,
    before: row.beforeJson ? JSON.parse(row.beforeJson) : null,
    after: row.afterJson ? JSON.parse(row.afterJson) : null,
  }));
}

const shown = (entry: JournalEntry) => ({
  what: headline(entry), context: entry.context, action: entry.action, lines: entry.lines.map(lineText),
});
const read = async (rows: JournalChange[], card?: { table: string; key: string }) => (await loadJournalEntries(rows, { card })).map(shown);

const row = (values: Partial<JournalChange> & Pick<JournalChange, "table">): JournalChange => (
  { id: 1, recordKey: "1", action: "update", before: null, after: null, ...values }
);

const GAME = "AFA Olaine — FK Paraugciems, 09.05.2026";

describe("rows of real writes", () => {
  before(async () => {
    await applySchema();
    await insertTestAdmin();
    data = await insertDataset(db);
  });

  async function lineupOf(playerId: number) {
    const lineups = await db.select().from(schema.gameLineups).where(eq(schema.gameLineups.gameId, data.games.homeWin));
    return lineups.find((line) => line.playerId === playerId)!;
  }

  test("a lineup row says whose number changed, in which game", async () => {
    const [keeper] = await db.select().from(schema.players).where(eq(schema.players.name, "Kārlis Izdomātais"));
    const line = await lineupOf(keeper.id);
    const rows = await journalOf((writer) => writer.update(schema.gameLineups, { id: line.id }, { number: 21, isStarter: false }));
    assert.deepEqual(await read(rows), [{
      what: "Spēles sastāvs: Kārlis Izdomātais", context: GAME, action: "mainīts",
      lines: ["Numurs: 1 → 21", "Sastāvā: pamatsastāvā → rezervē"],
    }]);
    // On the game's own «Vēsture» the game is not repeated.
    assert.deepEqual(await read(rows, { table: "games", key: String(data.games.homeWin) }), [{
      what: "Sastāvs: Kārlis Izdomātais", context: null, action: "mainīts",
      lines: ["Numurs: 1 → 21", "Sastāvā: pamatsastāvā → rezervē"],
    }]);
  });

  test("a game is created and changed in words: sides, championship, date, result, yes and no", async () => {
    const [source] = await db.select().from(schema.games).where(eq(schema.games.id, data.games.homeWin));
    let id = 0;
    const created = await journalOf(async (writer) => {
      id = (await writer.insert(schema.games, {
        homeEntryId: source.homeEntryId, awayOpponentId: source.awayOpponentId, venueId: source.venueId,
        date: "2026-06-13", startTime: "10:30", createdAt: 1,
      })).id;
    });
    assert.deepEqual(await read(created), [{
      what: "Spēle AFA Olaine — FK Paraugciems, 13.06.2026", context: null, action: "izveidota",
      lines: [
        "Saimnieki: AFA Olaine", "Viesi: FK Paraugciems", "Čempionāts: Parauga līga U15", "Datums: 13.06.2026",
        "Sākuma laiks: 10:30", "Vieta: Olaines pilsētas stadions",
      ],
    }]);

    const result = await journalOf((writer) => writer.update(schema.games, { id }, { homeScore: 3, awayScore: 1, extraTime: true, status: "technical" }));
    assert.deepEqual((await read(result))[0].lines, ["Stāvoklis: Normāla → Tehniskais rezultāts", "Rezultāts: — → 3:1", "Bija papildlaiks: nē → jā"]);
    // Half of a score has no other half in the row, so it is not made into a result.
    const correction = await journalOf((writer) => writer.update(schema.games, { id }, { homeScore: 4 }));
    assert.deepEqual((await read(correction))[0].lines, ["Saimnieku vārti: 3 → 4"]);

    const other = await journalOf((writer) => writer.insert(schema.opponents, { sportId: 1, name: "JFK Lācēni", createdAt: 1 }));
    const moved = await journalOf((writer) => writer.update(schema.games, { id }, { awayOpponentId: Number(other[0].recordKey) }));
    assert.deepEqual((await read(moved))[0].lines, ["Viesi: FK Paraugciems → JFK Lācēni"]);
  });

  test("deleted records are named from their last data, parts included", async () => {
    let id = 0;
    await journalOf(async (writer) => {
      const venue = await writer.insert(schema.venues, { name: "Parauga halle", createdAt: 1 });
      const event = await writer.insert(schema.events, { title: "Kluba talka", date: "2026-04-25", startTime: "10:00", endTime: "12:00", venueId: venue.id, createdAt: 1 });
      await writer.insert(schema.eventTeams, { eventId: event.id, teamId: 2 });
      id = event.id;
    });
    const [event] = await db.select().from(schema.events).where(eq(schema.events.id, id));
    const rows = await journalOf(async (writer) => {
      await writer.remove(schema.events, { id });
      await writer.remove(schema.venues, { id: event.venueId });
    });
    assert.deepEqual(await read(rows), [
      { what: "Notikuma komanda: U15 (Futbols)", context: "„Kluba talka”", action: "noņemta", lines: [] },
      {
        what: "Kluba notikums „Kluba talka”", context: null, action: "dzēsts",
        lines: ["Nosaukums: Kluba talka", "Datums: 25.04.2026", "Sākuma laiks: 10:00", "Beigu laiks: 12:00", "Vieta: Parauga halle"],
      },
      { what: "Vieta Parauga halle", context: null, action: "dzēsta", lines: ["Nosaukums: Parauga halle"] },
    ]);
  });

  test("a team roster row reads by player, and from the card of the player or the team without repeating it", async () => {
    const [roster] = await db.select().from(schema.teamRosters).limit(1);
    const rows = await journalOf((writer) => writer.update(schema.teamRosters, { id: roster.id }, { position: "Uzbrucējs", hasLeft: true }));
    const lines = ["Pozīcija: nav norādīta → Uzbrucējs", "Aizgājis: nē → jā"];
    assert.deepEqual(await read(rows), [{ what: "Komandas sastāvs: Pēteris Paraugs", context: "U15 (Futbols), sezona 2026", action: "mainīts", lines }]);
    assert.deepEqual(await read(rows, { table: "players", key: String(roster.playerId) }), [{ what: "Komandas sastāvs", context: "U15 (Futbols), sezona 2026", action: "mainīts", lines }]);
    assert.deepEqual(await read(rows, { table: "teams", key: String(roster.teamId) }), [{ what: "Sastāvs: Pēteris Paraugs", context: "sezona 2026", action: "mainīts", lines }]);
  });

  test("service columns are hidden, photos read as present or not, long texts from where they differ", async () => {
    const lead = "Garš ievads par kluba sezonu, kas abās rakstībās ir vienāds līdz pat beigām, un tad";
    let id = 0;
    const created = await journalOf(async (writer) => {
      id = (await writer.insert(schema.partners, { name: "Parauga partneris", photoId: 3, websiteUrl: "https://example.com/", createdAt: 1 })).id;
      await writer.insert(schema.clubPages, { title: "Par klubu", slug: "par-klubu", description: "Īsi", body: `<p>${lead} A.</p>`, createdAt: 1, updatedAt: 1 });
    });
    assert.deepEqual((await read(created))[0], {
      what: "Partneris „Parauga partneris”", context: null, action: "izveidots",
      lines: ["Nosaukums: Parauga partneris", "Logotips: ir", "Izmērs: Liels", "Balts uz tumša fona: nē", "Saite: https://example.com/"],
    });
    const page = Number(created[1].recordKey);
    const textChange = await journalOf((writer) => writer.update(schema.clubPages, { id: page }, { body: `<p>${lead} B.</p>`, updatedAt: 2 }));
    assert.match((await read(textChange))[0].lines[0], /^Lapas teksts: …[^<]*A\. → …[^<]*B\.$/);
    const markup = await journalOf((writer) => writer.update(schema.clubPages, { id: page }, { body: `<p><strong>${lead} B.</strong></p>`, updatedAt: 3 }));
    assert.deepEqual((await read(markup))[0].lines, ["Lapas teksts: mainīts noformējums"]);

    const removed = await journalOf((writer) => writer.remove(schema.partners, { id }));
    assert.equal((await read(removed))[0].lines[1], "Logotips: bija");
  });

  test("a column or a table the schema no longer has is shown as stored", async () => {
    const [column, table, removed] = await read([
      row({ table: "venues", recordKey: "999", before: { capacity: 100 }, after: { capacity: 250 } }),
      row({ table: "old_table", recordKey: "3", before: { title: "Vecais", note: null }, after: { title: "Jaunais", note: null } }),
      row({ table: "old_table", recordKey: "3", action: "delete", before: { title: "Jaunais", note: null } }),
    ]);
    assert.deepEqual(column.lines, ["capacity: 100 → 250"]);
    assert.deepEqual([table.what, table.lines], ["old_table", ["title: Vecais → Jaunais"]]);
    assert.deepEqual(removed.lines, ["title: Jaunais"]);
  });

  test("a merge, a replaced protocol, a confirmed value, a technical change and the migration's row", async () => {
    const ids: number[] = [];
    await journalOf(async (writer) => {
      for (const name of ["Laukums A", "Laukums B"]) ids.push((await writer.insert(schema.venues, { name, createdAt: 1 })).id);
    });
    const [gone, kept] = ids;
    const merged = await journalOf((writer) => writer.remove(schema.venues, { id: gone }, { mark: { merge: gone, into: kept } }));
    assert.deepEqual((await read(merged))[0].lines, ["Apvienots ar: Laukums B", "Nosaukums: Laukums A"]);

    const confirmed = await journalOf((writer) => writer.recordSet(schema.venues, { id: kept }, ["name"]));
    assert.deepEqual((await read(confirmed))[0].lines, ["Apstiprināts, vērtība nemainījās", "Nosaukums: Laukums B"]);

    assert.deepEqual((await read([row({ table: "games", recordKey: String(data.games.homeWin), after: { protocol: "replaced" } })]))[0], {
      what: `Spēle ${GAME}`, context: null, action: "mainīta", lines: ["Protokols saglabāts no jauna"],
    });
    assert.deepEqual((await read([row({ table: "sources", recordKey: "999", before: { is_enabled: false }, after: { is_enabled: true } })]))[0].lines, ["Mainīti tikai tehniskie dati"]);
    assert.deepEqual((await read([row({ table: MIGRATION_TABLE, after: { schema: "1.0.0", pairs: {} } })]))[0], {
      what: "Datubāze", context: null, action: "mainīta", lines: ["Dati pārnesti no iepriekšējās datubāzes"],
    });
    // Nothing known about the record: it keeps its number.
    assert.equal((await read([row({ table: "venues", recordKey: "999", before: { address: null }, after: { address: "Parauga iela 2" } })]))[0].what, "Vieta № 999");
    assert.equal((await read([row({ table: "site_settings", before: { phone: "+371 20000000" }, after: { phone: "+371 00000000" } })]))[0].what, "Iestatījumi");
  });

  test("a person's clicks on the sync say what was clicked and what was done", async () => {
    const [source] = await db.insert(schema.sources).values({ entryId: 1, type: "viola", isEnabled: true, createdAt: 1 }).returning();
    const [proposal] = await db.insert(schema.syncProposals).values({
      sourceId: source.id, kind: "unknown_venue", subjectKey: "venue:x", message: "Vieta nav zināma", lastSeenAt: 1, createdAt: 1,
    }).returning();
    const click = (table: string, recordKey: string, action: JournalChange["action"], before: Record<string, unknown> | null, after: Record<string, unknown> | null) =>
      row({ table, recordKey, action, before, after });
    assert.deepEqual(await read([
      click("sync_proposals", String(proposal.id), "update", { status: "open" }, { status: "rejected" }),
      click("sync_proposals", "999", "update", { status: "rejected" }, { status: "open" }),
      click("sync_runs", "7", "create", null, { status: "running", started_at: 1 }),
      click("sync_runs", "8", "create", null, { status: "running", started_at: 1, source_ids: [source.id] }),
      click("sync_ignored_games", "3", "delete", { label: "2026-05-12 18:00 A — B", source_type: "lff", external_id: "5" }, null),
    ]), [
      { what: `Ieteikums № ${proposal.id}`, context: "Vieta nav zināma", action: "noraidīts", lines: [] },
      { what: "Ieteikums № 999", context: null, action: "atvērts no jauna", lines: [] },
      { what: "Ielāde № 7", context: null, action: "palaista ar roku", lines: ["Pieslēgumi: visi"] },
      { what: "Ielāde № 8", context: null, action: "palaista ar roku", lines: ["Pieslēgumi: Viola · AFA Olaine"] },
      { what: "Dzēstā spēle: 2026-05-12 18:00 A — B", context: null, action: "atgriezta ielādei", lines: [] },
    ]);
  });

  test("an event of the protocol names the player, the kind with its time and the side", async () => {
    const rows = await journalOf((writer) => writer.insert(schema.gameEvents, {
      gameId: data.games.homeWin, kind: "goal", side: "away", playerName: "Jānis Svešais", minute: 90, addedMinutes: 3, sequence: 9, createdAt: 1,
    }));
    assert.deepEqual(await read(rows), [{
      what: "Spēles notikums: Jānis Svešais", context: `Vārti 90+3', ${GAME}`, action: "pievienots",
      lines: ["Veids: Vārti", "Puse: FK Paraugciems", "Spēlētājs: Jānis Svešais", "Laiks: 90+3'"],
    }]);
  });

  test("a side that changed is told by place, not by the team that sits there now", async () => {
    const [event] = await db.select().from(schema.gameEvents).where(eq(schema.gameEvents.gameId, data.games.homeWin));
    const rows = await journalOf((writer) => writer.update(schema.gameEvents, { id: event.id }, { side: "away" }));
    assert.deepEqual((await read(rows)).map(({ lines }) => lines), [["Puse: saimnieki → viesi"]]);
    await journalOf((writer) => writer.update(schema.gameEvents, { id: event.id }, { side: "home" }));
  });

  test("the other parts are named by their own words and their owner", async () => {
    const rows = await journalOf(async (writer) => {
      const at = { createdAt: 1 };
      const source = await writer.insert(schema.sources, { entryId: 1, type: "lff", isEnabled: true, ...at });
      await writer.insert(schema.sourceLinks, { sourceId: source.id, name: "team", url: "https://example.com/komanda", ...at });
      await writer.insert(schema.gameSources, { gameId: data.games.homeWin, sourceId: source.id, externalId: "77", lastSeenAt: 1, ...at });
      await writer.insert(schema.playerAliases, { ownerId: 1, kind: "external_id", sourceType: "lff", value: "123", ...at });
      await writer.insert(schema.gameStaff, { gameId: data.games.homeWin, side: "home", staffId: 1, roleText: "Galvenais treneris", ...at });
      await writer.insert(schema.gameReferees, { gameId: data.games.homeWin, name: "Jānis Tiesnesītis", ...at });
      await writer.insert(schema.staffPositions, { staffId: 1, roleId: 1, ...at });
      await writer.insert(schema.homePhotos, { photoId: 2, position: 0, ...at });
    });
    assert.deepEqual((await read(rows)).map(({ what, context }) => [what, context]), [
      ["Avots: LFF", "AFA Olaine (Parauga līga U15)"],
      ["Avota saite: Komandas lapa", "LFF · AFA Olaine"],
      ["Spēles avots: LFF · AFA Olaine", GAME],
      ["Spēlētāja variants: „123”", "Pēteris Paraugs"],
      ["Spēles vadība: Andris Trenerītis", GAME],
      ["Spēles tiesnesis: Jānis Tiesnesītis", GAME],
      ["Amats: Andris Trenerītis", "Klubs"],
      ["Sākumlapas attēls: sezonas-sakums.jpg", null],
    ]);
  });

  test("a season, a championship and an entry are headed with their parent, and valued without it", async () => {
    const created = await journalOf(async (writer) => {
      const season = await writer.insert(schema.seasons, { sportId: 1, name: "2027", createdAt: 1 });
      const championship = await writer.insert(schema.championships, { seasonId: season.id, name: "Parauga kauss", createdAt: 1 });
      await writer.insert(schema.entries, { championshipId: championship.id, name: "AFA Olaine", createdAt: 1 });
    });
    assert.deepEqual((await read(created)).map(({ what }) => what), [
      "Sezona 2027 (Futbols)", "Čempionāts Parauga kauss (2027)", "Pieteikums AFA Olaine (Parauga kauss)",
    ]);
    assert.ok((await read(created))[2].lines.includes("Čempionāts: Parauga kauss"));
  });

  test("names are read per kind of record, not per row", async () => {
    const lineups = await db.select().from(schema.gameLineups).where(eq(schema.gameLineups.gameId, data.games.homeWin));
    const one = row({ table: "game_lineups", recordKey: String(lineups[0].id), before: { number: 1, game_id: data.games.homeWin }, after: { number: 2, game_id: data.games.homeWin } });
    const countQueries = async (rows: JournalChange[]) => {
      let queries = 0;
      const counting = new Proxy(db, {
        get(target, property) {
          if (property === "select") queries += 1;
          const value = Reflect.get(target, property, target);
          return typeof value === "function" ? value.bind(target) : value;
        },
      }) as Executor;
      await loadJournalEntries(rows, {}, counting);
      return queries;
    };
    const many = lineups.map((line) => ({ ...one, recordKey: String(line.id) }));
    assert.ok(many.length > 1);
    assert.equal(await countQueries([...many, ...many, ...many]), await countQueries([one]));
  });
});
