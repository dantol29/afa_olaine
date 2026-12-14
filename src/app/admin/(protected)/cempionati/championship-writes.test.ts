import assert from "node:assert/strict";
import { before, describe, test } from "node:test";

import { eq } from "drizzle-orm";

import * as schema from "@/db/schema";
import { loadHomeChampionship } from "@/lib/home-championship-server";

import { journalMark, journalSince } from "../../../../../test/admin-content";
import { applySchema, db, TEST_ADMIN_ID, insertTestAdmin } from "../../../../../test/db";
import { type Dataset, insertDataset } from "../../../../../test/dataset";
import { formData } from "../../../../../test/form";
import { makeMainChampionship, saveChampionship } from "./championship-writes";

// The homepage's main championship is chosen only by «Padarīt par galveno» on Čempionāti; creating or editing a
// championship never changes which one it is, unless the edit makes the main one unable to be it.

let data: Dataset;
const by = { userId: TEST_ADMIN_ID, afterCommit: () => {} };

before(async () => {
  await applySchema();
  await insertTestAdmin();
  data = await insertDataset(db);
});

const championship = async (id: number) => (await db.select().from(schema.championships).where(eq(schema.championships.id, id)))[0];
const card = (name: string, seasonId: number, flags: Record<string, string> = { isCurrent: "on" }) =>
  formData({ name, seasonId: String(seasonId), sortOrder: "99", ...flags });
const mainId = async () => (await loadHomeChampionship())?.id ?? null;
const orders = async () => (await db.select({ id: schema.championships.id, sortOrder: schema.championships.sortOrder })
  .from(schema.championships).orderBy(schema.championships.id)).filter((row) => row.sortOrder !== null);

async function create(name: string, seasonId: number) {
  const created = await saveChampionship(null, card(name, seasonId), by);
  assert.ok("ok" in created, JSON.stringify(created));
  return created.ok.id;
}

/** An entry of the main team, which lets a current football championship be the main one. */
async function enterMainTeam(championshipId: number) {
  const [entry] = await db.insert(schema.entries).values({ championshipId, name: `AFA ${championshipId}`, createdAt: Date.now() }).returning();
  await db.insert(schema.entryTeams).values({ entryId: entry.id, teamId: data.teams.main });
}

// The tests share one database and follow one another.
let cup: number;
let otherSeason: number;

describe("the homepage's main championship", () => {
  test("new: no sort_order; an edit and a move to another season keep it", async () => {
    const id = await create("Kauss", data.seasons.football);
    assert.equal((await championship(id)).sortOrder, null);

    const [other] = await db.insert(schema.seasons).values({ sportId: data.sports.football, name: "2030", sortOrder: 2030, createdAt: Date.now() }).returning();
    otherSeason = other.id;
    await db.update(schema.championships).set({ sortOrder: 4 }).where(eq(schema.championships.id, id));
    assert.ok("ok" in await saveChampionship(id, card("Kauss 2", otherSeason), by));
    assert.equal((await championship(id)).sortOrder, 4);
    cup = id;
  });

  test("«Padarīt par galveno» wins across all seasons: sort_order 1 on it, none on every other", async () => {
    await db.insert(schema.entryTeams).values({ entryId: data.entries.first, teamId: data.teams.main });
    await enterMainTeam(cup);
    assert.equal(await mainId(), data.championships.league);

    const mark = await journalMark();
    const result = await makeMainChampionship(cup, data.championships.league, by);
    assert.ok("ok" in result, JSON.stringify(result));
    assert.equal(await mainId(), cup);
    assert.deepEqual(await orders(), [{ id: cup, sortOrder: 1 }]);
    assert.deepEqual((await journalSince(mark)).map((row) => row.after), [{ sort_order: null }, { sort_order: 1 }]);
  });

  test("refused and nothing written: a stale window, the main one itself, one that cannot be the main one", async () => {
    const friendly = await create("Draudzības", data.seasons.football);
    await enterMainTeam(friendly);
    await db.update(schema.championships).set({ isFriendly: true }).where(eq(schema.championships.id, friendly));
    const past = await create("Vecais", data.seasons.football);
    await enterMainTeam(past);
    await db.update(schema.championships).set({ isCurrent: false }).where(eq(schema.championships.id, past));
    const empty = await create("Bez pieteikuma", data.seasons.football);

    const league = data.championships.league;
    const mark = await journalMark();
    assert.deepEqual(await makeMainChampionship(league, league, by), { error: "Galvenais čempionāts jau ir cits; pārlādējiet lapu." });
    assert.deepEqual(await makeMainChampionship(league, null, by), { error: "Galvenais čempionāts jau ir cits; pārlādējiet lapu." });
    assert.deepEqual(await makeMainChampionship(cup, cup, by), { error: "Šis čempionāts jau ir galvenais; pārlādējiet lapu." });
    for (const id of [friendly, past, empty, 999_999]) {
      assert.deepEqual(await makeMainChampionship(id, cup, by), { error: "Šis čempionāts vairs nevar būt galvenais; pārlādējiet lapu." });
    }
    assert.deepEqual(await journalSince(mark), []);
  });

  test("an edit that lets an older championship be the main one again does not move the mark to it", async () => {
    // Nothing is chosen: the rule takes the oldest of those that can be it.
    await db.update(schema.championships).set({ sortOrder: null }).where(eq(schema.championships.id, cup));
    const league = data.championships.league;
    assert.ok("ok" in await saveChampionship(league, card("Parauga līga U15", data.seasons.football, {}), by));
    assert.equal(await mainId(), cup, "no longer current: the next one takes over");

    assert.ok("ok" in await saveChampionship(league, card("Parauga līga U15", data.seasons.football), by));
    assert.equal(await mainId(), cup);
    assert.deepEqual(await orders(), [{ id: cup, sortOrder: 1 }]);
  });
});
