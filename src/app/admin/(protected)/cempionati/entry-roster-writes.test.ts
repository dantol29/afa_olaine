import assert from "node:assert/strict";
import { before, describe, test } from "node:test";

import { and, eq } from "drizzle-orm";

import * as schema from "@/db/schema";
import { loadEntryRoster } from "@/lib/admin-sports-data";
import type { Answers, RosterPlan } from "@/lib/preview/roster-plan";

import { journalMark, journalSince, journalSummary } from "../../../../../test/admin-content";
import { applySchema, db, TEST_ADMIN_ID, insertTestAdmin } from "../../../../../test/db";
import { type Dataset, insertDataset } from "../../../../../test/dataset";
import { formData } from "../../../../../test/form";
import { addEntryPlayersToTeam, previewEntryRoster, saveEntryRoster } from "./entry-roster-writes";
import { createEntry } from "./entry-writes";
import { removeEntryRosterRow, saveEntryRosterRow } from "../../../../../test/admin-rows";

// An entry's roster through the shared preview. The entry has no connection, so nothing may be left as a stored
// question: the two namesakes ("Pēteris Paraugs", told apart only by birthdate in the made-up dataset) are asked in
// the preview, answered by the admin, and the save is written by the admin with no row in sync_proposals or
// sync_runs. The step "then connect LFF" belongs to the background sync and is not tested here.

let data: Dataset;
const afterCommit = () => {};
const by = { userId: TEST_ADMIN_ID, afterCommit };
const NO_OPTIONS = { positionLetters: false, firstNumberIsRow: false, surnameFirst: false };

before(async () => {
  await applySchema();
  await insertTestAdmin();
  data = await insertDataset(db);
});

async function newEntry(name: string): Promise<number> {
  const result = await createEntry(data.championships.league, formData({ name }), by);
  assert.ok("ok" in result, JSON.stringify(result));
  return result.ok.id;
}

async function preview(entryId: number, input: unknown): Promise<RosterPlan> {
  const result = await previewEntryRoster(entryId, input);
  assert.ok("ok" in result, JSON.stringify(result));
  return result.ok;
}

function submission(input: unknown, plan: RosterPlan, answers: Answers) {
  return { input, answers, versions: Object.fromEntries(plan.rows.map((row) => [row.key, row.version])) };
}

async function serviceCounts() {
  return { proposals: await db.$count(schema.syncProposals), runs: await db.$count(schema.syncRuns) };
}

async function rosterOf(entryId: number) {
  return db.select().from(schema.entryRosters).where(eq(schema.entryRosters.entryId, entryId));
}

describe("an entry without connections and two namesakes (acceptance)", () => {
  const text = "Pēteris Paraugs Nr 14\nPēteris Paraugs Nr 15";
  const paste = { kind: "paste", text, options: NO_OPTIONS };

  test("the preview asks about both rows, keyed to the entry, and stores nothing", async () => {
    const entryId = await newEntry("AFA Olaine-3");
    assert.equal(await db.$count(schema.sources, eq(schema.sources.entryId, entryId)), 0);
    const mark = await journalMark();
    const plan = await preview(entryId, paste);
    assert.deepEqual(plan.rows.map((row) => [row.autoPlayerId, row.candidates.map((candidate) => candidate.id)]), [
      [null, [data.players.namesakeOlder, data.players.namesakeYounger]],
      [null, [data.players.namesakeOlder, data.players.namesakeYounger]],
    ]);
    assert.ok(plan.rows.every((row) => row.key.startsWith(`who:entry:${entryId}|`)));
    assert.deepEqual(await journalSince(mark), []);
    assert.deepEqual(await serviceCounts(), { proposals: 0, runs: 0 });
  });

  test("unanswered rows are refused and nothing is saved", async () => {
    const entryId = await newEntry("AFA Olaine-4");
    const plan = await preview(entryId, paste);
    const result = await saveEntryRoster(entryId, submission(paste, plan, {}), by);
    assert.ok("error" in result && /jāatbild/.test(result.error));
    assert.deepEqual(await rosterOf(entryId), []);
    assert.deepEqual(await serviceCounts(), { proposals: 0, runs: 0 });
  });

  test("answered — saved by the admin: one existing namesake, one new hidden player, no question rows", async () => {
    const entryId = await newEntry("AFA Olaine-5");
    const plan = await preview(entryId, paste);
    const mark = await journalMark();
    const result = await saveEntryRoster(entryId, submission(paste, plan, {
      [plan.rows[0].key]: { kind: "player", playerId: data.players.namesakeYounger },
      [plan.rows[1].key]: { kind: "new", name: "Pēteris Paraugs", birthdate: "05.05.2013", status: "external", approximateDate: true },
    }), by);
    assert.deepEqual(result, { ok: { createdPlayers: 1, added: 2, changed: 0, unchanged: 0 } });

    const rows = await rosterOf(entryId);
    const created = await db.select().from(schema.players).where(eq(schema.players.birthdate, "2013-05-05"));
    assert.equal(created.length, 1);
    assert.deepEqual([created[0].isVisible, created[0].status], [false, "external"]);
    assert.deepEqual(rows.map((row) => [row.playerId, row.number]).sort((a, b) => a[1]! - b[1]!), [
      [data.players.namesakeYounger, 14], [created[0].id, 15],
    ]);

    const journal = await journalSince(mark);
    assert.deepEqual(journalSummary(journal), ["entry_rosters create", "players create", "entry_rosters create"]);
    assert.ok(journal.every((row) => row.actor === "admin"));
    const actorSources = await db.select({ sourceId: schema.auditLog.actorSourceId }).from(schema.auditLog);
    assert.ok(actorSources.every((row) => row.sourceId === null));
    assert.deepEqual(await serviceCounts(), { proposals: 0, runs: 0 });
  });

  test("a row whose basis changed since the preview is 'novecojis' and nothing is saved", async () => {
    const entryId = await newEntry("AFA Olaine-6");
    const plan = await preview(entryId, paste);
    // Meanwhile one of the namesakes joins this roster in another tab.
    await db.insert(schema.entryRosters).values({ entryId, playerId: data.players.namesakeOlder, number: 3, createdAt: Date.now() });
    const result = await saveEntryRoster(entryId, submission(paste, plan, {
      [plan.rows[0].key]: { kind: "player", playerId: data.players.namesakeOlder },
      [plan.rows[1].key]: { kind: "player", playerId: data.players.namesakeYounger },
    }), by);
    assert.ok("stale" in result);
    assert.deepEqual(result.stale.staleKeys.sort(), plan.rows.map((row) => row.key).sort());
    assert.deepEqual((await rosterOf(entryId)).map((row) => row.playerId), [data.players.namesakeOlder]);
  });
});

describe("document formats and manual rows", () => {
  test("the Jelgava document: the first number is the row, the letter is the position", async () => {
    const entryId = await newEntry("Jelgavas pieteikums");
    const input = { kind: "paste", text: "1\tKārlis Izdomātais\t30.11.2011\tV\n2\tIeva Jaunā\t01.02.2012\tP", options: { positionLetters: true, firstNumberIsRow: true, surnameFirst: false } };
    const plan = await preview(entryId, input);
    assert.deepEqual(plan.rows.map((row) => [row.line.number, row.line.position]), [[null, "Vārtsargs"], [null, "Pussargs"]]);
    // Name + exact date of one player on file is a reliable sign.
    assert.equal(plan.rows[0].autoPlayerId, data.players.goalkeeper);

    // The same text without the format flags would read other numbers and positions: the flags travel with the save.
    const result = await saveEntryRoster(entryId, submission(input, plan, {
      [plan.rows[1].key]: { kind: "new", name: "Ieva Jaunā", birthdate: "01.02.2012", status: "active", approximateDate: false },
    }), by);
    assert.deepEqual(result, { ok: { createdPlayers: 1, added: 2, changed: 0, unchanged: 0 } });
    assert.deepEqual((await rosterOf(entryId)).map((row) => [row.number, row.position]), [[null, "Vārtsargs"], [null, "Pussargs"]]);
  });

  test("'Pievienot manuāli' goes through the same preview; a midfielder stays one after editing the number", async () => {
    const entryId = await newEntry("Manuālais pieteikums");
    const input = { kind: "manual", rows: [{ name: "Mārtiņš Testiņš", birthdate: "21.05.1998", number: 10, position: "Pussargs" }, { name: "", birthdate: "", number: null, position: null }] };
    const plan = await preview(entryId, input);
    assert.equal(plan.rows.length, 1);
    assert.equal(plan.rows[0].autoPlayerId, data.players.senior);
    const result = await saveEntryRoster(entryId, submission(input, plan, {}), by);
    assert.ok("ok" in result, JSON.stringify(result));

    const [row] = await rosterOf(entryId);
    assert.equal(row.position, "Pussargs");
    const edited = await saveEntryRosterRow(row.id, formData({ number: "8", position: "Pussargs" }), by);
    assert.ok("ok" in edited);
    const [after] = await rosterOf(entryId);
    assert.deepEqual([after.number, after.position], [8, "Pussargs"]);
    assert.ok("error" in await saveEntryRosterRow(row.id, formData({ number: "8", position: "Libero" }), by));
  });

  test("a manual row with another position than the four is refused before the preview", async () => {
    const entryId = await newEntry("Nederīgs pieteikums");
    const result = await previewEntryRoster(entryId, { kind: "manual", rows: [{ name: "A B", birthdate: "", number: null, position: "Libero" }] });
    assert.ok("error" in result && /pozīcija/.test(result.error));
  });

  test("removing a row journals it; the player stays", async () => {
    const entryId = await newEntry("Noņemšanas pieteikums");
    await db.insert(schema.entryRosters).values({ entryId, playerId: data.players.goalkeeper, createdAt: Date.now() });
    const [row] = await rosterOf(entryId);
    const mark = await journalMark();
    assert.ok("ok" in await removeEntryRosterRow(row.id, by));
    assert.deepEqual(journalSummary(await journalSince(mark)), ["entry_rosters delete"]);
    assert.equal(await db.$count(schema.players, eq(schema.players.id, data.players.goalkeeper)), 1);
  });
});

describe("marks in the roster", () => {
  test("'viesis' is computed from the linked team's season roster, 'bijušais' from the player's status", async () => {
    await db.update(schema.players).set({ status: "former" }).where(eq(schema.players.id, data.players.senior));
    await db.insert(schema.entryRosters).values({ entryId: data.entries.first, playerId: data.players.senior, createdAt: Date.now() });
    const rows = await loadEntryRoster({ id: data.entries.first, seasonId: data.seasons.football, sportId: data.sports.football, teamIds: [data.teams.footballU15] });
    const marks = Object.fromEntries(rows.map((row) => [row.player.id, [row.isGuest, row.isFormer]]));
    assert.deepEqual(marks[data.players.namesakeOlder], [false, false]);
    // The senior plays in the main team, not in the U15 linked to the entry: a guest here.
    assert.deepEqual(marks[data.players.senior], [true, true]);
    await db.delete(schema.entryRosters).where(and(eq(schema.entryRosters.entryId, data.entries.first), eq(schema.entryRosters.playerId, data.players.senior)));
    await db.update(schema.players).set({ status: "active" }).where(eq(schema.players.id, data.players.senior));
  });
});

describe("«Uzvārds pirmais» on an entry's pasted text", () => {
  const text = "Sarakstnieks Nils 30.11.2011";
  const paste = (surnameFirst: boolean) => ({ kind: "paste", text, options: { ...NO_OPTIONS, surnameFirst } });

  test("ticked, the name is read surname first; unticked, as written", async () => {
    const entryId = await newEntry("AFA Olaine-U");
    assert.deepEqual((await preview(entryId, paste(false))).rows.map((row) => row.line.name), ["Sarakstnieks Nils"]);
    const plan = await preview(entryId, paste(true));
    assert.deepEqual(plan.rows.map((row) => row.line.name), ["Nils Sarakstnieks"]);
    const input = paste(true);
    assert.ok("ok" in await saveEntryRoster(entryId, submission(input, plan, {
      [plan.rows[0].key]: { kind: "new", name: plan.rows[0].line.name, birthdate: "30.11.2011", status: "active", approximateDate: false },
    }), by));
    assert.equal(await db.$count(schema.players, eq(schema.players.name, "Nils Sarakstnieks")), 1);
  });
});

describe("«Pievienot komandas sastāvam» on Pieteikums", () => {
  async function linkedEntry(name: string, teamId: number | null, playerIds: number[]): Promise<number> {
    const entryId = await newEntry(name);
    if (teamId !== null) await db.insert(schema.entryTeams).values({ entryId, teamId });
    if (playerIds.length > 0) await db.insert(schema.entryRosters).values(playerIds.map((playerId) => ({ entryId, playerId, createdAt: Date.now() })));
    return entryId;
  }
  const ask = (entryId: number, teamId: number, playerIds: number[]) =>
    addEntryPlayersToTeam(entryId, formData({ teamId: String(teamId), playerId: playerIds.map(String) }), by);
  const teamRows = (playerId: number) => db.select().from(schema.teamRosters).where(and(
    eq(schema.teamRosters.playerId, playerId), eq(schema.teamRosters.teamId, data.teams.footballU15), eq(schema.teamRosters.seasonId, data.seasons.football),
  ));

  test("a guest gets a row of the team's season without number, position or photo; one already there is left alone", async () => {
    const entryId = await linkedEntry("AFA Olaine-V1", data.teams.footballU15, [data.players.senior, data.players.goalkeeper]);
    const result = await ask(entryId, data.teams.footballU15, [data.players.senior, data.players.goalkeeper]);
    assert.deepEqual(result, { ok: { added: 1, returned: 0, already: 1 } });
    const [row] = await teamRows(data.players.senior);
    assert.deepEqual([row.number, row.position, row.photoId, row.hasLeft], [null, null, null, false]);
    const [kept] = await teamRows(data.players.goalkeeper);
    assert.equal(kept.number, 1);
  });

  test("asked again nothing is added; a player who left the team comes back", async () => {
    const entryId = await linkedEntry("AFA Olaine-V2", data.teams.footballU15, [data.players.senior]);
    assert.deepEqual(await ask(entryId, data.teams.footballU15, [data.players.senior]), { ok: { added: 0, returned: 0, already: 1 } });
    await db.update(schema.teamRosters).set({ hasLeft: true }).where(and(
      eq(schema.teamRosters.playerId, data.players.senior), eq(schema.teamRosters.teamId, data.teams.footballU15),
    ));
    assert.deepEqual(await ask(entryId, data.teams.footballU15, [data.players.senior]), { ok: { added: 0, returned: 1, already: 0 } });
    assert.equal((await teamRows(data.players.senior))[0].hasLeft, false);
  });

  test("a team the entry does not have, a player outside the entry and an empty ticking are refused and write nothing", async () => {
    const withoutTeam = await linkedEntry("AFA Olaine-V3", null, [data.players.senior]);
    const withTeam = await linkedEntry("AFA Olaine-V4", data.teams.footballU15, [data.players.senior]);
    const before = await db.$count(schema.teamRosters);
    for (const refused of [
      await ask(withoutTeam, data.teams.footballU15, [data.players.senior]),
      await ask(withTeam, data.teams.futsalU15, [data.players.senior]),
      await ask(withTeam, data.teams.footballU15, [data.players.namesakeOlder]),
      await ask(withTeam, data.teams.footballU15, []),
      await ask(999999, data.teams.footballU15, [data.players.senior]),
    ]) assert.ok("error" in refused, JSON.stringify(refused));
    assert.equal(await db.$count(schema.teamRosters), before);
  });
});
