import assert from "node:assert/strict";
import { before, beforeEach, describe, test } from "node:test";

import { eq } from "drizzle-orm";

import * as schema from "@/db/schema";
import { mainChangeOf, readHomeChoice, readHomeState } from "@/lib/home-championship-server";
import { type HomeChange, homeChampionshipAfter } from "@/lib/rules/home-championship";

import { applySchema, db, insertTestAdmin, TEST_ADMIN_ID } from "../../../../../test/db";
import { type Dataset, insertDataset } from "../../../../../test/dataset";
import { formData } from "../../../../../test/form";
import { saveSport } from "../sezonas/sport-writes";
import { saveChampionship } from "./championship-writes";
import { createEntry, deleteEntry, moveEntry, saveEntry } from "./entry-writes";

// The homepage's main championship (rules/home-championship.ts) between the admin's writes: a former main one that
// can be it again does not take the place back, whichever write brings it back; the main one that can no longer be
// it gives way to the next one, and the confirmation window names that very one before the write.

let data: Dataset;
const by = { userId: TEST_ADMIN_ID, afterCommit: () => {} };

before(async () => {
  await applySchema();
  await insertTestAdmin();
  data = await insertDataset(db);
});

const mainId = async () => (await readHomeChoice(db)).mainId;
const sortOrders = async (...ids: number[]) => {
  const rows = await db.select({ id: schema.championships.id, sortOrder: schema.championships.sortOrder }).from(schema.championships);
  return ids.map((id) => rows.find((row) => row.id === id)?.sortOrder ?? null);
};

let counter = 0;
/** A current football championship with one entry linked to `teamIds`. */
async function championshipWithEntry(teamIds: number[], fields: Partial<typeof schema.championships.$inferInsert> = {}) {
  counter += 1;
  const createdAt = Date.UTC(2026, 0, 1) + counter;
  const [row] = await db.insert(schema.championships).values({ seasonId: data.seasons.football, name: `Čempionāts ${counter}`, isCurrent: true, createdAt, ...fields }).returning();
  const [entry] = await db.insert(schema.entries).values({ championshipId: row.id, name: `AFA ${counter}`, createdAt }).returning();
  if (teamIds.length > 0) await db.insert(schema.entryTeams).values(teamIds.map((teamId) => ({ entryId: entry.id, teamId })));
  return { id: row.id, name: row.name, entryId: entry.id, entryName: entry.name };
}

const unlinkTeams = (entryId: number) => db.delete(schema.entryTeams).where(eq(schema.entryTeams.entryId, entryId));
const setMainTeam = (teamId: number) => db.update(schema.sports).set({ mainTeamId: teamId }).where(eq(schema.sports.id, data.sports.football));
const card = (championship: { name: string }, flags: Record<string, string>) => formData({ name: championship.name, seasonId: String(data.seasons.football), ...flags });
const sportCard = (mainTeamId: number | null) => formData({
  name: "Futbols", description: "", mainTeamId: mainTeamId === null ? "" : String(mainTeamId), currentSeasonId: String(data.seasons.football),
});
const ok = (result: object) => assert.ok("ok" in result, JSON.stringify(result));

// Each test starts with nothing able to be the main one but its own championships; the main team is the dataset's.
beforeEach(async () => {
  await db.update(schema.championships).set({ isCurrent: false, sortOrder: null });
  await setMainTeam(data.teams.main);
});

/** F was the main one (sort_order 1) and can no longer be it; N took over by the rule. */
async function formerMain(dropF: (f: Awaited<ReturnType<typeof championshipWithEntry>>) => Promise<unknown>, nTeams = [data.teams.main]) {
  const f = await championshipWithEntry([data.teams.main], { sortOrder: 1 });
  const n = await championshipWithEntry(nTeams);
  assert.equal(await mainId(), f.id);
  await dropF(f);
  assert.equal(await mainId(), n.id, "the next one took over");
  assert.deepEqual(await sortOrders(f.id, n.id), [1, null], "F keeps its old mark");
  return { f, n };
}

async function assertStillMain(n: { id: number }, f: { id: number }) {
  assert.equal(await mainId(), n.id);
  assert.deepEqual(await sortOrders(n.id, f.id), [1, null], "the mark moves to the one that stays");
}

describe("a former main championship able to be it again stays behind the current one", () => {
  test("through the championship's card («Aktuāls» ticked again)", async () => {
    const { f, n } = await formerMain((f) => db.update(schema.championships).set({ isCurrent: false }).where(eq(schema.championships.id, f.id)));
    ok(await saveChampionship(f.id, card(f, { isCurrent: "on" }), by));
    await assertStillMain(n, f);
  });

  test("through an entry's «Pamati» (the main team ticked again)", async () => {
    const { f, n } = await formerMain((f) => unlinkTeams(f.entryId));
    ok(await saveEntry(f.entryId, formData({ name: f.entryName, teamIds: [String(data.teams.main)] }), by));
    await assertStillMain(n, f);
  });

  test("through a new entry of the main team", async () => {
    const { f, n } = await formerMain((f) => unlinkTeams(f.entryId));
    ok(await createEntry(f.id, formData({ name: "AFA jauns", teamIds: [String(data.teams.main)] }), by));
    await assertStillMain(n, f);
  });

  test("through moving an entry of the main team into it", async () => {
    const away = await championshipWithEntry([], { isCurrent: false });
    const { f, n } = await formerMain((f) => db.update(schema.entries).set({ championshipId: away.id }).where(eq(schema.entries.id, f.entryId)));
    ok(await moveEntry(f.entryId, formData({ championshipId: String(f.id) }), by));
    await assertStillMain(n, f);
  });

  test("through the sport's main team changed back", async () => {
    // N plays with both teams, F only with the main one; for a while the U15 team was the main team.
    const { f, n } = await formerMain(() => setMainTeam(data.teams.footballU15), [data.teams.main, data.teams.footballU15]);
    ok(await saveSport(data.sports.football, sportCard(data.teams.main), by));
    await assertStillMain(n, f);
  });
});

/** The window's forecast before the write, then the write: the forecast names the main one the write leaves. */
async function forecastThenWrite(change: HomeChange, write: () => Promise<object>) {
  const state = await readHomeState(db);
  const forecast = homeChampionshipAfter(state.data, change);
  const named = mainChangeOf(state, change);
  ok(await write());
  assert.equal(await mainId(), forecast);
  return named;
}

describe("the main championship that can no longer be it: the window names the next one", () => {
  test("«Aktuāls» taken off", async () => {
    const f = await championshipWithEntry([data.teams.main], { sortOrder: 1 });
    const n = await championshipWithEntry([data.teams.main]);
    const named = await forecastThenWrite({ kind: "championship", championshipId: f.id, isCurrent: false }, () => saveChampionship(f.id, card(f, {}), by));
    assert.deepEqual(named, { from: `${f.name} (2026)`, to: `${n.name} (2026)` });
  });

  test("marked friendly", async () => {
    const f = await championshipWithEntry([data.teams.main], { sortOrder: 1 });
    const n = await championshipWithEntry([data.teams.main]);
    const named = await forecastThenWrite({ kind: "championship", championshipId: f.id, isFriendly: true },
      () => saveChampionship(f.id, card(f, { isCurrent: "on", isFriendly: "on" }), by));
    assert.deepEqual(named, { from: `${f.name} (2026)`, to: `${n.name} (2026)` });
  });

  test("the main team's entry: the team taken off, the entry deleted, the entry moved away", async () => {
    for (const action of ["unlink", "delete", "move"] as const) {
      await db.update(schema.championships).set({ isCurrent: false, sortOrder: null });
      const f = await championshipWithEntry([data.teams.main], { sortOrder: 1 });
      const n = await championshipWithEntry([data.teams.main]);
      const away = await championshipWithEntry([], { isCurrent: false });
      const named = action === "unlink"
        ? await forecastThenWrite({ kind: "entryTeams", entryId: f.entryId, teamIds: [data.teams.footballU15] },
          () => saveEntry(f.entryId, formData({ name: f.entryName, teamIds: [String(data.teams.footballU15)] }), by))
        : action === "delete"
          ? await forecastThenWrite({ kind: "entryRemoved", entryId: f.entryId }, () => deleteEntry(f.entryId, by).then((result) => ("ok" in result ? { ok: true } : result)))
          : await forecastThenWrite({ kind: "entryMoved", entryId: f.entryId, championshipId: away.id },
            () => moveEntry(f.entryId, formData({ championshipId: String(away.id) }), by));
      assert.deepEqual(named, { from: `${f.name} (2026)`, to: `${n.name} (2026)` }, action);
    }
  });

  test("another main team, or none", async () => {
    const f = await championshipWithEntry([data.teams.main], { sortOrder: 1 });
    const n = await championshipWithEntry([data.teams.footballU15]);
    let named = await forecastThenWrite({ kind: "mainTeam", sportId: data.sports.football, teamId: data.teams.footballU15 },
      () => saveSport(data.sports.football, sportCard(data.teams.footballU15), by));
    assert.deepEqual(named, { from: `${f.name} (2026)`, to: `${n.name} (2026)` });
    named = await forecastThenWrite({ kind: "mainTeam", sportId: data.sports.football, teamId: null }, () => saveSport(data.sports.football, sportCard(null), by));
    assert.deepEqual(named, { from: `${n.name} (2026)`, to: null });
  });

  test("a change that keeps the main one names nothing", async () => {
    const f = await championshipWithEntry([data.teams.main], { sortOrder: 1 });
    await championshipWithEntry([data.teams.main]);
    const named = await forecastThenWrite({ kind: "entryTeams", entryId: f.entryId, teamIds: [data.teams.main, data.teams.footballU15] },
      () => saveEntry(f.entryId, formData({ name: f.entryName, teamIds: [String(data.teams.main), String(data.teams.footballU15)] }), by));
    assert.equal(named, null);
  });
});
