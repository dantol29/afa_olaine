import assert from "node:assert/strict";
import { before, describe, test } from "node:test";

import { and, eq } from "drizzle-orm";

import * as schema from "@/db/schema";
import { APPROXIMATE_DATE_NOTE } from "@/lib/preview/person-match";
import { type Answers, initialAnswers, type RosterPlan } from "@/lib/preview/roster-plan";

import { journalMark, journalSince, journalSummary } from "../../../../../test/admin-content";
import { applySchema, db, TEST_ADMIN_ID, insertTestAdmin } from "../../../../../test/db";
import { type Dataset, insertDataset } from "../../../../../test/dataset";
import { formData } from "../../../../../test/form";
import { previewRosterImport, saveRosterImport } from "./roster-import-writes";
import { saveRosterRow } from "../../../../../test/admin-rows";

// "Importēt sarakstu" through the preview: pasted text has no connection, so no question is stored anywhere; the
// admin answers every "Kas tas ir?" before saving, and the save is written as the admin. The save rebuilds the plan
// and refuses everything when a row's basis changed since the preview. Made-up people from the test dataset: two
// "Pēteris Paraugs" told apart by birthdate, both in the football U15 roster.

let data: Dataset;
const afterCommit = () => {};
const by = { userId: TEST_ADMIN_ID, afterCommit };

before(async () => {
  await applySchema();
  await insertTestAdmin();
  data = await insertDataset(db);
});

async function preview(teamId: number, text: string, surnameFirst = false): Promise<RosterPlan> {
  const result = await previewRosterImport(teamId, data.seasons.football, text, surnameFirst);
  assert.ok("ok" in result, JSON.stringify(result));
  return result.ok;
}

function submission(text: string, plan: RosterPlan, answers: Answers, surnameFirst = false) {
  return { text, surnameFirst, answers, versions: Object.fromEntries(plan.rows.map((row) => [row.key, row.version])) };
}

async function serviceCounts() {
  return { proposals: await db.$count(schema.syncProposals), runs: await db.$count(schema.syncRuns), journal: await db.$count(schema.auditLog) };
}

async function rosterRow(playerId: number, teamId: number) {
  const [row] = await db.select().from(schema.teamRosters).where(and(
    eq(schema.teamRosters.playerId, playerId), eq(schema.teamRosters.teamId, teamId), eq(schema.teamRosters.seasonId, data.seasons.football),
  ));
  return row;
}

describe("two namesakes", () => {
  test("the preview asks about both rows and writes nothing anywhere", async () => {
    const counts = await serviceCounts();
    const plan = await preview(data.teams.main, "Pēteris Paraugs Nr 14\nPēteris Paraugs Nr 15");
    assert.deepEqual(plan.rows.map((row) => [row.autoPlayerId, row.candidates.map((candidate) => candidate.id)]), [
      [null, [data.players.namesakeOlder, data.players.namesakeYounger]],
      [null, [data.players.namesakeOlder, data.players.namesakeYounger]],
    ]);
    assert.deepEqual(await serviceCounts(), counts);
  });

  test("the chosen people are saved, written by the admin, with no question rows", async () => {
    const text = "Pēteris Paraugs Nr 14\nPēteris Paraugs Nr 15";
    const plan = await preview(data.teams.main, text);
    const counts = await serviceCounts();
    const mark = await journalMark();
    const result = await saveRosterImport(data.teams.main, data.seasons.football, submission(text, plan, {
      [plan.rows[0].key]: { kind: "player", playerId: data.players.namesakeYounger },
      [plan.rows[1].key]: { kind: "player", playerId: data.players.namesakeOlder },
    }), by);
    assert.deepEqual(result, { ok: { createdPlayers: 0, added: 2, changed: 0, unchanged: 0 } });

    assert.equal((await rosterRow(data.players.namesakeYounger, data.teams.main)).number, 14);
    assert.equal((await rosterRow(data.players.namesakeOlder, data.teams.main)).number, 15);
    const journal = await journalSince(mark);
    assert.deepEqual(journalSummary(journal), ["team_rosters create", "team_rosters create"]);
    assert.ok(journal.every((row) => row.actor === "admin"));
    const sources = await db.select({ sourceId: schema.auditLog.actorSourceId }).from(schema.auditLog);
    assert.ok(sources.every((row) => row.sourceId === null));
    const after = await serviceCounts();
    assert.deepEqual([after.proposals, after.runs], [counts.proposals, counts.runs]);
    assert.equal(after.proposals, 0);
  });
});

describe("two new players with different statuses", () => {
  test("each is created hidden with the chosen status; the approximate date is noted", async () => {
    const text = "Jānis Jaunais 01.02.2014 Nr 21\nAnna Jaunā Nr 22";
    const plan = await preview(data.teams.footballU15, text);
    assert.deepEqual(plan.rows.map((row) => row.candidates.length), [0, 0]);
    const mark = await journalMark();
    const result = await saveRosterImport(data.teams.footballU15, data.seasons.football, submission(text, plan, {
      [plan.rows[0].key]: { kind: "new", name: "Jānis Jaunais", birthdate: "01.02.2014.", status: "active", approximateDate: false },
      [plan.rows[1].key]: { kind: "new", name: "Anna Jaunā", birthdate: "15.06.2014", status: "external", approximateDate: true },
    }), by);
    assert.deepEqual(result, { ok: { createdPlayers: 2, added: 2, changed: 0, unchanged: 0 } });

    const created = await db.select().from(schema.players);
    const janis = created.find((row) => row.name === "Jānis Jaunais");
    const anna = created.find((row) => row.name === "Anna Jaunā");
    assert.ok(janis && anna);
    assert.deepEqual([janis.status, janis.isVisible, janis.birthdate, janis.adminNote], ["active", false, "2014-02-01", null]);
    assert.deepEqual([anna.status, anna.isVisible, anna.birthdate, anna.adminNote], ["external", false, "2014-06-15", APPROXIMATE_DATE_NOTE]);
    assert.equal((await rosterRow(anna.id, data.teams.footballU15)).number, 22);
    const journal = await journalSince(mark);
    assert.deepEqual(journalSummary(journal), ["players create", "team_rosters create", "players create", "team_rosters create"]);
    assert.ok(journal.every((row) => row.actor === "admin"));
  });
});

describe("surname first", () => {
  test("preview and save read the same turned-around name; a save without the tick is stale", async () => {
    const text = "Liepiņa Elza 05.05.2013";
    const plan = await preview(data.teams.footballU15, text, true);
    assert.equal(plan.rows[0].line.name, "Elza Liepiņa");
    const answers = initialAnswers(plan);

    const unticked = await saveRosterImport(data.teams.footballU15, data.seasons.football, submission(text, plan, answers, false), by);
    assert.ok("stale" in unticked, JSON.stringify(unticked));

    const result = await saveRosterImport(data.teams.footballU15, data.seasons.football, submission(text, plan, answers, true), by);
    assert.deepEqual(result, { ok: { createdPlayers: 1, added: 1, changed: 0, unchanged: 0 } });
    assert.equal(await db.$count(schema.players, eq(schema.players.name, "Elza Liepiņa")), 1);
  });

  test("a tick that is not a boolean is refused", async () => {
    const preview = await previewRosterImport(data.teams.footballU15, data.seasons.football, "Liepiņa Elza", "true");
    assert.ok("error" in preview);
    const save = await saveRosterImport(data.teams.footballU15, data.seasons.football,
      { text: "Liepiņa Elza", surnameFirst: "true", answers: {}, versions: {} }, by);
    assert.ok("error" in save);
  });
});

describe("players on file", () => {
  test("a roster row is updated from the text; the player's card stays as it was", async () => {
    const text = "Kārlis Izdomātais 30.11.2011 Nr 12";
    const plan = await preview(data.teams.footballU15, text);
    assert.equal(plan.rows[0].autoPlayerId, data.players.goalkeeper);
    const [card] = await db.select().from(schema.players).where(eq(schema.players.id, data.players.goalkeeper));
    const result = await saveRosterImport(data.teams.footballU15, data.seasons.football, submission(text, plan, {}), by);
    assert.deepEqual(result, { ok: { createdPlayers: 0, added: 0, changed: 1, unchanged: 0 } });
    assert.equal((await rosterRow(data.players.goalkeeper, data.teams.footballU15)).number, 12);
    const [cardAfter] = await db.select().from(schema.players).where(eq(schema.players.id, data.players.goalkeeper));
    assert.deepEqual(cardAfter, card);
  });
});

describe("refusals: nothing is saved", () => {
  const text = "Pēteris Paraugs\nPēteris Paraugs";

  async function refused(answers: (plan: RosterPlan) => Answers, pattern: RegExp) {
    const plan = await preview(data.teams.main, text);
    const counts = await serviceCounts();
    const result = await saveRosterImport(data.teams.main, data.seasons.football, submission(text, plan, answers(plan)), by);
    assert.ok("error" in result, JSON.stringify(result));
    assert.match(result.error, pattern);
    assert.deepEqual(await serviceCounts(), counts);
  }

  test("an unanswered question", async () => {
    await refused((plan) => ({ [plan.rows[0].key]: { kind: "skip" } }), /jāatbild/);
  });

  test("a player who is not among the row's candidates", async () => {
    await refused((plan) => ({
      [plan.rows[0].key]: { kind: "player", playerId: data.players.goalkeeper },
      [plan.rows[1].key]: { kind: "skip" },
    }), /nav starp piedāvātajiem/);
  });

  test("one player for two rows", async () => {
    await refused((plan) => ({
      [plan.rows[0].key]: { kind: "player", playerId: data.players.namesakeOlder },
      [plan.rows[1].key]: { kind: "player", playerId: data.players.namesakeOlder },
    }), /divām rindām/);
  });

  test("a broken submission", async () => {
    const result = await saveRosterImport(data.teams.main, data.seasons.football, { text, answers: "all" }, by);
    assert.ok("error" in result);
  });
});

describe("stale basis", () => {
  test("a roster row changed after the preview: the row comes back 'novecojis', nothing is saved; answered again, it saves", async () => {
    const text = "Pēteris Paraugs Nr 33";
    const plan = await preview(data.teams.footballU15, text);
    const answers: Answers = { [plan.rows[0].key]: { kind: "player", playerId: data.players.namesakeOlder } };
    const row = await rosterRow(data.players.namesakeOlder, data.teams.footballU15);
    assert.ok("ok" in await saveRosterRow(row.id, formData({ number: "8", position: "" }), by));

    const mark = await journalMark();
    const stale = await saveRosterImport(data.teams.footballU15, data.seasons.football, submission(text, plan, answers), by);
    assert.ok("stale" in stale, JSON.stringify(stale));
    assert.deepEqual(stale.stale.staleKeys, [plan.rows[0].key]);
    assert.deepEqual(await journalSince(mark), []);
    assert.equal((await rosterRow(data.players.namesakeOlder, data.teams.footballU15)).number, 8);

    const fresh = stale.stale.plan;
    const saved = await saveRosterImport(data.teams.footballU15, data.seasons.football, submission(text, fresh, answers), by);
    assert.deepEqual(saved, { ok: { createdPlayers: 0, added: 0, changed: 1, unchanged: 0 } });
    assert.equal((await rosterRow(data.players.namesakeOlder, data.teams.footballU15)).number, 33);
  });

  test("a namesake created after the preview makes the 'new player' answer stale", async () => {
    const text = "Marta Vēlākā 03.03.2013";
    const plan = await preview(data.teams.footballU15, text);
    const answers: Answers = { [plan.rows[0].key]: { kind: "new", name: "Marta Vēlākā", birthdate: "03.03.2013", status: "external", approximateDate: false } };
    await db.insert(schema.players).values({ name: "Marta Vēlākā", birthdate: "2013-03-03", status: "active", isVisible: true, createdAt: Date.now() });

    const counts = await serviceCounts();
    const result = await saveRosterImport(data.teams.footballU15, data.seasons.football, submission(text, plan, answers), by);
    assert.ok("stale" in result);
    assert.notEqual(result.stale.plan.rows[0].autoPlayerId, null);
    assert.deepEqual(await serviceCounts(), counts);
    assert.equal(await db.$count(schema.players, eq(schema.players.name, "Marta Vēlākā")), 1);
  });
});
