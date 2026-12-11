import assert from "node:assert/strict";
import { before, describe, test, type TestContext } from "node:test";

import { and, eq, sql } from "drizzle-orm";

import * as schema from "@/db/schema";
import { loadHomeStandingsLink, loadLeagueStandingsForDisplay, readEntryStandings } from "@/lib/league-standings-server";
import { parseStandingsHtml } from "@/lib/standings";
import { insertDataset, type Dataset } from "../../test/dataset";
import { applySchema, db } from "../../test/db";
import { mockFetch, OTRA_LIGA_FIXTURES_URL, OTRA_LIGA_STANDINGS_URL, readLffFixture } from "../../test/lff";

const page = readLffFixture("otra-liga-2026.html");
const at = { createdAt: Date.UTC(2026, 0, 1) };
let data: Dataset;

before(async () => {
  await applySchema();
  data = await insertDataset(db);
  // The main team plays in the dataset's championship, which makes it the homepage's; both of our entries there have an
  // LFF source with the group's table page.
  await db.insert(schema.entryTeams).values({ entryId: data.entries.first, teamId: data.teams.main });
  for (const entryId of [data.entries.first, data.entries.second]) {
    const [source] = await db.insert(schema.sources).values({ entryId, type: "lff", isEnabled: true, isScheduled: true, ...at }).returning();
    await db.insert(schema.sourceLinks).values([
      { sourceId: source.id, name: "team", url: OTRA_LIGA_FIXTURES_URL, ...at },
      { sourceId: source.id, name: "standings", url: OTRA_LIGA_STANDINGS_URL, ...at },
    ]);
  }
});

/** Every row of every table of the database (service tables included), to see that nothing was inserted, changed or
 *  deleted. */
async function snapshotAllRows(): Promise<Record<string, unknown[]>> {
  const tables = await db.all<{ name: string }>(sql`SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name`);
  const snapshot: Record<string, unknown[]> = {};
  for (const { name } of tables) snapshot[name] = await db.all(sql.raw(`SELECT * FROM "${name}" ORDER BY rowid`));
  return snapshot;
}

// React's cache() around getLeagueStandingsForDisplay only caches inside a server render, so the loader is called
// directly. The home page block (LeagueStandingsSection) renders nothing when the main league has no rows.

describe("league tables", () => {
  test("the homepage shows the main championship's table with its name and logo", async (t) => {
    const calls = mockFetch(t, page);
    const leagues = await loadLeagueStandingsForDisplay();
    assert.equal(leagues.length, 1);
    const [league] = leagues;
    assert.equal(league.label, "Parauga līga U15");
    assert.equal(league.logoUrl, "/uploads/leagues/parauga-liga.png");
    assert.equal(league.isMainLeague, true);
    assert.equal(league.url, OTRA_LIGA_STANDINGS_URL);
    assert.ok(league.standings.some((row) => row.team === "AFA Olaine"));
    assert.equal(calls.length, 1);
  });

  test("a failed read shows the table empty, with no stand-in table", async (t) => {
    mockFetch(t, new Error("network down"));
    const leagues = await loadLeagueStandingsForDisplay();
    assert.deepEqual(leagues.map((league) => [league.label, league.standings.length]), [["Parauga līga U15", 0]]);
  });

  test("showing a table with club logos writes nothing (required change 3)", async (t) => {
    mockFetch(t, page);
    const before = await snapshotAllRows();
    const [league] = await loadLeagueStandingsForDisplay();
    // The page does carry club logos, as LFF's does; earlier the site stored them while showing the table.
    assert.ok(league.standings.some((row) => row.logo !== null));
    assert.deepEqual(await snapshotAllRows(), before);
    assert.deepEqual(before.audit_log, []);
  });
});

// Required change 4: our row is found by the entry's LFF number and name variants, in whichever group's table it is;
// never by the word "Olaine", and with no stand-in table when it is not found.
describe("our table and row (required change 4)", () => {
  const OUR_NUMBER = "13841";
  /** The first group gets another club called "FK Olaine"; a reading by the word "Olaine" would take its table. */
  const twoOlaines = page.replaceAll('href="/klubi/bfc-daugavpils-2-11945/', 'href="/klubi/fk-olaine-99999/').replaceAll(">BFC Daugavpils-2<", ">FK Olaine<");
  /** Our club as the page spells it, unlike the entry's name. */
  const respelled = (html: string) => html.replaceAll(">AFA Olaine<", ">AFA Olaine / Parauga<");

  async function addAlias(t: TestContext, values: { kind: "name" | "external_id"; sourceType: string | null; value: string }) {
    const [alias] = await db.insert(schema.entryAliases).values({ ownerId: data.entries.first, ...values, ...at }).returning();
    t.after(() => db.delete(schema.entryAliases).where(eq(schema.entryAliases.id, alias.id)));
  }

  const marked = (rows: { pos: number; team: string; isOurs: boolean }[]) => rows.filter((row) => row.isOurs).map((row) => [row.pos, row.team]);

  test("two groups with AFA and FK Olaine: the entry's number picks its group's table and its row", async (t) => {
    await addAlias(t, { kind: "external_id", sourceType: "lff", value: OUR_NUMBER });
    mockFetch(t, respelled(twoOlaines));
    const [league] = await loadLeagueStandingsForDisplay();
    assert.deepEqual(league.standings.map((row) => row.team), ["FK Liepāja-2 / LFS", "FK Ķekava / Auda", "AFA Olaine / Parauga", "FK Iecava"]);
    assert.deepEqual(marked(league.standings), [[7, "AFA Olaine / Parauga"]]);
  });

  test("a name variant of the entry finds the row when the link carries no number", async (t) => {
    await addAlias(t, { kind: "name", sourceType: null, value: "AFA Olaine / Parauga" });
    mockFetch(t, respelled(twoOlaines).replaceAll(`/klubi/afa-olaine-${OUR_NUMBER}/`, "/klubi/afa-olaine/"));
    const [league] = await loadLeagueStandingsForDisplay();
    assert.deepEqual(marked(league.standings), [[7, "AFA Olaine / Parauga"]]);
  });

  test("two of our entries in one group share the club number; the name tells them apart", async (t) => {
    await addAlias(t, { kind: "external_id", sourceType: "lff", value: OUR_NUMBER });
    // The group's last row becomes our second entry, under the same club number.
    mockFetch(t, page.replaceAll('href="/klubi/fk-iecava-36432/', `href="/klubi/afa-olaine-${OUR_NUMBER}/`).replaceAll(">FK Iecava<", ">AFA Olaine-2<"));
    const [league] = await loadLeagueStandingsForDisplay();
    assert.deepEqual(marked(league.standings), [[7, "AFA Olaine"]]);
  });

  test("the number in the entry's «Komandas lapa» link is enough, as for the load", async (t) => {
    const [source] = await db.select().from(schema.sources).where(eq(schema.sources.entryId, data.entries.first));
    const where = and(eq(schema.sourceLinks.sourceId, source.id), eq(schema.sourceLinks.name, "team"));
    const [link] = await db.select().from(schema.sourceLinks).where(where);
    await db.update(schema.sourceLinks).set({ url: `https://lff.lv/klubi/afa-olaine-${OUR_NUMBER}/?cid=1` }).where(where);
    t.after(() => db.update(schema.sourceLinks).set({ url: link.url }).where(where));
    mockFetch(t, respelled(twoOlaines));
    const [league] = await loadLeagueStandingsForDisplay();
    assert.deepEqual(marked(league.standings), [[7, "AFA Olaine / Parauga"]]);
  });

  test("no row of ours (neither the number nor a name): no table, not another group's", async (t) => {
    mockFetch(t, respelled(twoOlaines));
    const leagues = await loadLeagueStandingsForDisplay();
    assert.deepEqual(leagues.map((league) => [league.label, league.standings.length]), [["Parauga līga U15", 0]]);
  });

  test("no table link: no table block at all", async (t) => {
    const links = await db.select().from(schema.sourceLinks).where(eq(schema.sourceLinks.name, "standings"));
    await db.delete(schema.sourceLinks).where(eq(schema.sourceLinks.name, "standings"));
    t.after(() => db.insert(schema.sourceLinks).values(links));
    const calls = mockFetch(t, page);
    assert.deepEqual(await loadLeagueStandingsForDisplay(), []);
    assert.equal(calls.length, 0);
  });
});

// «Testēt tabulu» and the warning of Sākums read the table by the homepage's own rule, with a loader of their own.
describe("readEntryStandings", () => {
  const load = (html: string) => async (url: string) => parseStandingsHtml(html, url);

  test("read and our row found: every table, and where we are", async () => {
    const read = await readEntryStandings(data.entries.first, OTRA_LIGA_STANDINGS_URL, load(page));
    assert.ok(read.status === "ok");
    assert.equal(read.tables[read.ours.tableIndex][read.ours.rowIndex].team, "AFA Olaine");
  });

  test("two of our entries in one group are told apart by the name", async () => {
    const both = page.replaceAll('href="/klubi/fk-iecava-36432/', 'href="/klubi/afa-olaine-13841/').replaceAll(">FK Iecava<", ">AFA Olaine-2<");
    const rowOf = async (entryId: number) => {
      const read = await readEntryStandings(entryId, OTRA_LIGA_STANDINGS_URL, load(both));
      assert.ok(read.status === "ok");
      return read.tables[read.ours.tableIndex][read.ours.rowIndex].team;
    };
    assert.deepEqual([await rowOf(data.entries.first), await rowOf(data.entries.second)], ["AFA Olaine", "AFA Olaine-2"]);
  });

  test("read without our row: the tables are still given", async () => {
    const read = await readEntryStandings(data.entries.first, OTRA_LIGA_STANDINGS_URL, load(page.replaceAll(">AFA Olaine<", ">Cits klubs<")));
    assert.ok(read.status === "noOurRow");
    assert.ok(read.tables.length > 0);
  });

  test("not read: the reason", async () => {
    const read = await readEntryStandings(data.entries.first, OTRA_LIGA_STANDINGS_URL, async () => { throw new Error("HTTP 404"); });
    assert.deepEqual(read, { status: "readFailed", error: "HTTP 404" });
  });

  test("the homepage's link names its entry and connection", async () => {
    const link = await loadHomeStandingsLink();
    assert.ok(link);
    const [source] = await db.select().from(schema.sources).where(eq(schema.sources.entryId, data.entries.first));
    assert.deepEqual([link.entryId, link.sourceId, link.url], [data.entries.first, source.id, OTRA_LIGA_STANDINGS_URL]);
  });
});
