import assert from "node:assert/strict";
import { before, describe, test } from "node:test";

import { sql } from "drizzle-orm";

import * as schema from "@/db/schema";
import { loadLeagueStandingsForDisplay } from "@/lib/league-standings-server";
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
    const [source] = await db.insert(schema.sources).values({ entryId, type: "lff", isEnabled: true, ...at }).returning();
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
