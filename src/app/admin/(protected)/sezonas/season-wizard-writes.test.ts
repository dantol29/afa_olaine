import assert from "node:assert/strict";
import { before, describe, test } from "node:test";

import { and, eq, inArray } from "drizzle-orm";

import * as schema from "@/db/schema";
import { loadAttention } from "@/lib/admin-attention";

import { journalMark, journalSince, journalSummary } from "../../../../../test/admin-content";
import { applySchema, db, insertTeam, TEST_ADMIN_ID, insertTestAdmin } from "../../../../../test/db";
import { type Dataset, insertDataset } from "../../../../../test/dataset";
import {
  buildWizardPlan, makeSeasonCurrent, NO_CURRENT_SEASON_MESSAGE, OUTDATED_PLAN_MESSAGE, previewNewSeason, saveNewSeason,
  type WizardPlan,
} from "./season-wizard-writes";

// The "Jauna sezona" wizard on the test dataset (football: season 2026 with U15 and the main team; futsal: season
// 2026/27 with U15). Everything here is made up. The season 2027 is created by the first save; later tests go into
// that draft.

let data: Dataset;
let u17: number;
let leftPlayer: number;
let pastRowsBefore: Awaited<ReturnType<typeof rosterOf>>;
const afterCommit = () => {};
const by = { userId: TEST_ADMIN_ID, afterCommit };

type Move = { rowId: number; targetTeamId: number | null };

async function rosterOf(seasonId: number) {
  return db.select().from(schema.teamRosters).where(eq(schema.teamRosters.seasonId, seasonId));
}

async function rowOf(playerId: number, teamId: number, seasonId: number) {
  const [row] = await db.select().from(schema.teamRosters).where(and(
    eq(schema.teamRosters.playerId, playerId), eq(schema.teamRosters.teamId, teamId), eq(schema.teamRosters.seasonId, seasonId),
  ));
  return row;
}

async function seasonNamed(sportId: number, name: string) {
  const [season] = await db.select().from(schema.seasons).where(and(eq(schema.seasons.sportId, sportId), eq(schema.seasons.name, name)));
  return season;
}

/** Every current-season row of the sport goes to its own team, except those overridden. */
async function sameTeamMoves(seasonId: number, overrides: Record<number, number | null> = {}): Promise<Move[]> {
  const rows = await rosterOf(seasonId);
  return rows.filter((row) => !row.hasLeft).map((row) => ({ rowId: row.id, targetTeamId: row.id in overrides ? overrides[row.id] : row.teamId }));
}

function footballInput(name: string, moves: Move[]) {
  return { sportId: data.sports.football, season: { kind: "new", name }, moves };
}

async function plan(input: unknown): Promise<WizardPlan> {
  const result = await previewNewSeason(input);
  assert.ok("ok" in result, JSON.stringify(result));
  return result.ok;
}

async function save(input: unknown, version: string) {
  return saveNewSeason({ input, version }, by);
}

/** The draft season 2027 of football with the current rosters carried in; made when missing, so a test does not rely on an earlier one. */
async function ensureDraft() {
  const existing = await seasonNamed(data.sports.football, "2027");
  if (existing) return existing;
  const input = footballInput("2027", await sameTeamMoves(data.seasons.football));
  const result = await save(input, (await plan(input)).version);
  assert.ok("ok" in result, JSON.stringify(result));
  return (await seasonNamed(data.sports.football, "2027"))!;
}

before(async () => {
  await applySchema();
  await insertTestAdmin();
  data = await insertDataset(db);
  u17 = (await insertTeam({ sportId: data.sports.football, name: "U17", sort: 2 })).id;
  const [player] = await db.insert(schema.players).values({
    name: "Jānis Aizgājis", birthdate: "2011-01-01", status: "active", isVisible: true, createdAt: Date.now(),
  }).returning();
  leftPlayer = player.id;
  await db.insert(schema.teamRosters).values({ playerId: leftPlayer, teamId: data.teams.footballU15, seasonId: data.seasons.football, number: 77, hasLeft: true, createdAt: Date.now() });
  // The older namesake has a position and the shared photo in the U15 roster; in futsal a position and no number.
  await db.update(schema.teamRosters).set({ position: "Uzbrucējs", photoId: data.photos.shared })
    .where(eq(schema.teamRosters.id, (await rowOf(data.players.namesakeOlder, data.teams.footballU15, data.seasons.football)).id));
  await db.update(schema.teamRosters).set({ number: null, position: "Universālis" })
    .where(eq(schema.teamRosters.id, (await rowOf(data.players.namesakeOlder, data.teams.futsalU15, data.seasons.futsal)).id));
});

describe("the same team: number, position and photo go along", () => {
  test("the check reads only: no season, no row, no journal row", async () => {
    const mark = await journalMark();
    const moves = await sameTeamMoves(data.seasons.football);
    const shown = await plan(footballInput("2027", moves));
    assert.deepEqual(shown.counts, { create: 4, exists: 0, left: 0 });
    assert.deepEqual(shown.season, { id: null, name: "2027", sortOrder: 2027, isNew: true });
    assert.equal(await seasonNamed(data.sports.football, "2027"), undefined);
    assert.deepEqual(await journalSince(mark), []);
  });

  test("the save creates the season and the rows, written by the admin; the left player stays behind", async () => {
    pastRowsBefore = await rosterOf(data.seasons.football);
    const input = footballInput("2027", await sameTeamMoves(data.seasons.football));
    const shown = await plan(input);
    const mark = await journalMark();
    const result = await save(input, shown.version);
    assert.ok("ok" in result, JSON.stringify(result));
    assert.deepEqual(result.ok.counts, { create: 4, exists: 0, left: 0 });

    const season = await seasonNamed(data.sports.football, "2027");
    assert.equal(season.sortOrder, 2027);
    const older = await rowOf(data.players.namesakeOlder, data.teams.footballU15, season.id);
    assert.deepEqual([older.number, older.position, older.photoId, older.hasLeft], [9, "Uzbrucējs", data.photos.shared, false]);
    assert.equal((await rowOf(data.players.senior, data.teams.main, season.id)).number, 10);
    assert.equal(await rowOf(leftPlayer, data.teams.footballU15, season.id), undefined);
    assert.equal((await rosterOf(season.id)).length, 4);

    const journal = await journalSince(mark);
    assert.deepEqual(journalSummary(journal), ["seasons create", ...Array(4).fill("team_rosters create")]);
    assert.ok(journal.every((row) => row.actor === "admin"));
  });

  test("the previous season is untouched and the site still shows it", async () => {
    // The rows of the past season are as they were (the left player's row included), and no journal row names one of them.
    const past = await rosterOf(data.seasons.football);
    assert.deepEqual(past, pastRowsBefore);
    assert.equal(past.length, 5);
    assert.equal((await rowOf(leftPlayer, data.teams.footballU15, data.seasons.football)).hasLeft, true);
    const [sport] = await db.select().from(schema.sports).where(eq(schema.sports.id, data.sports.football));
    assert.equal(sport.currentSeasonId, data.seasons.football);
    const pastKeys = new Set(past.map((row) => String(row.id)));
    const journal = await db.select().from(schema.auditLog).where(and(eq(schema.auditLog.tableName, "team_rosters"), eq(schema.auditLog.action, "update")));
    assert.ok(journal.every((row) => !pastKeys.has(row.recordKey)));
  });

  test("a repeat run writes nothing: every row is already there", async () => {
    const input = { ...footballInput("2027", await sameTeamMoves(data.seasons.football)) };
    const shown = await plan(input);
    assert.deepEqual(shown.counts, { create: 0, exists: 4, left: 0 });
    assert.equal(shown.season.isNew, false);
    const mark = await journalMark();
    const result = await save(input, shown.version);
    assert.ok("ok" in result);
    assert.deepEqual(await journalSince(mark), []);
  });

  test("a draft season chosen by its number is the same season", async () => {
    const draft = await ensureDraft();
    const shown = await plan({ sportId: data.sports.football, season: { kind: "draft", seasonId: draft.id }, moves: await sameTeamMoves(data.seasons.football) });
    assert.equal(shown.season.id, draft.id);
    assert.equal(shown.counts.exists, 4);
  });

  test("futsal: an empty number stays empty and the own position is carried", async () => {
    const input = { sportId: data.sports.futsal, season: { kind: "new", name: "2027/28" }, moves: await sameTeamMoves(data.seasons.futsal) };
    const shown = await plan(input);
    assert.equal(shown.season.sortOrder, 1);
    assert.ok("ok" in await save(input, shown.version));
    const season = await seasonNamed(data.sports.futsal, "2027/28");
    const row = await rowOf(data.players.namesakeOlder, data.teams.futsalU15, season.id);
    assert.deepEqual([row.number, row.position], [null, "Universālis"]);
  });
});

describe("another team: U15 → U17", () => {
  test("the new U17 row is empty; the U15 row of the past season stays", async () => {
    const draft = await ensureDraft();
    const younger = await rowOf(data.players.namesakeYounger, data.teams.footballU15, data.seasons.football);
    const input = { sportId: data.sports.football, season: { kind: "draft", seasonId: draft.id }, moves: await sameTeamMoves(data.seasons.football, { [younger.id]: u17 }) };
    const shown = await plan(input);
    assert.deepEqual(shown.counts, { create: 1, exists: 3, left: 0 });
    const line = shown.lines.find((candidate) => candidate.playerId === data.players.namesakeYounger)!;
    assert.deepEqual([line.targetTeamName, line.outcome, line.carried], ["U17", "create", null]);

    const mark = await journalMark();
    assert.ok("ok" in await save(input, shown.version));
    const moved = await rowOf(data.players.namesakeYounger, u17, draft.id);
    assert.deepEqual([moved.number, moved.position, moved.photoId], [null, null, null]);
    assert.equal((await rowOf(data.players.namesakeYounger, data.teams.footballU15, data.seasons.football)).number, 4);
    assert.deepEqual(journalSummary(await journalSince(mark)), ["team_rosters create"]);
  });

  test("a player sent to the same target from two teams makes one row; the row of the same team wins", async () => {
    // The goalkeeper is also in the main team of 2026; both rows go to U15 (own team is U15: its fields come along),
    // and the older namesake of U15 and the main team both go to U17 (neither is U17: one empty row).
    const goalkeeperMain = await db.insert(schema.teamRosters).values({
      playerId: data.players.goalkeeper, teamId: data.teams.main, seasonId: data.seasons.football, number: 31, createdAt: Date.now(),
    }).returning();
    const olderMain = await db.insert(schema.teamRosters).values({
      playerId: data.players.namesakeOlder, teamId: data.teams.main, seasonId: data.seasons.football, number: 19, createdAt: Date.now(),
    }).returning();
    try {
      const season = await ensureDraft();
      const rows = (await rosterOf(data.seasons.football)).filter((row) => !row.hasLeft);
      const olderU15 = rows.find((row) => row.playerId === data.players.namesakeOlder && row.teamId === data.teams.footballU15)!;
      const goalkeeperU15 = rows.find((row) => row.playerId === data.players.goalkeeper && row.teamId === data.teams.footballU15)!;
      const moves: Move[] = rows.map((row) => ({
        rowId: row.id,
        targetTeamId: row.id === goalkeeperMain[0].id ? data.teams.footballU15 : row.playerId === data.players.namesakeOlder ? u17 : row.teamId,
      }));
      const shown = await plan({ sportId: data.sports.football, season: { kind: "draft", seasonId: season.id }, moves });
      const goalkeeperLine = shown.lines.filter((line) => line.playerId === data.players.goalkeeper);
      assert.equal(goalkeeperLine.length, 1);
      assert.deepEqual([goalkeeperLine[0].rowId, goalkeeperLine[0].outcome], [goalkeeperU15.id, "exists"]);
      assert.deepEqual([...goalkeeperLine[0].fromTeamNames].sort(), ["Pamatsastāvs", "U15"]);
      const olderLine = shown.lines.filter((line) => line.playerId === data.players.namesakeOlder);
      assert.equal(olderLine.length, 1);
      assert.deepEqual([olderLine[0].targetTeamName, olderLine[0].outcome, olderLine[0].carried, olderLine[0].fromTeamNames.length], ["U17", "create", null, 2]);
      assert.ok(olderU15.id !== olderMain[0].id);

      // Into an empty season the row of the same team brings its fields (U15 number 1), not the main team's 31.
      const fresh = await plan({ sportId: data.sports.football, season: { kind: "new", name: "2031" }, moves });
      const freshLine = fresh.lines.find((line) => line.playerId === data.players.goalkeeper)!;
      assert.deepEqual([freshLine.rowId, freshLine.outcome, freshLine.carried?.number], [goalkeeperU15.id, "create", 1]);

      assert.ok("ok" in await saveNewSeason({ input: { sportId: data.sports.football, season: { kind: "draft", seasonId: season.id }, moves }, version: shown.version }, by));
      assert.equal((await rosterOf(season.id)).filter((row) => row.playerId === data.players.namesakeOlder && row.teamId === u17).length, 1);

      // Saved into an empty season, the row of the same team (U15, number 1) is what the new row starts from, not the main team's 31.
      const savedFresh = await save({ sportId: data.sports.football, season: { kind: "new", name: "2031" }, moves }, fresh.version);
      assert.ok("ok" in savedFresh, JSON.stringify(savedFresh));
      const fresh2031 = (await seasonNamed(data.sports.football, "2031"))!;
      assert.equal((await rowOf(data.players.goalkeeper, data.teams.footballU15, fresh2031.id)).number, 1);
    } finally {
      await db.delete(schema.teamRosters).where(inArray(schema.teamRosters.id, [goalkeeperMain[0].id, olderMain[0].id]));
    }
  });
});

describe("a repeat run into the draft", () => {
  test("a row the admin marked 'aizgājis' in the draft is skipped, not brought back; the rest is 'jau ir'", async () => {
    const season = await ensureDraft();
    const row = await rowOf(data.players.senior, data.teams.main, season.id);
    await db.update(schema.teamRosters).set({ hasLeft: true, number: 99 }).where(eq(schema.teamRosters.id, row.id));
    try {
      const input = { sportId: data.sports.football, season: { kind: "draft", seasonId: season.id }, moves: await sameTeamMoves(data.seasons.football) };
      const shown = await plan(input);
      assert.equal(shown.counts.left, 1);
      assert.equal(shown.lines.find((line) => line.playerId === data.players.senior)!.outcome, "left");

      const mark = await journalMark();
      assert.ok("ok" in await save(input, shown.version));
      const after = await rowOf(data.players.senior, data.teams.main, season.id);
      assert.deepEqual([after.hasLeft, after.number], [true, 99]);
      assert.deepEqual(await journalSince(mark), []);
    } finally {
      await db.update(schema.teamRosters).set({ hasLeft: false, number: 10 }).where(eq(schema.teamRosters.id, row.id));
    }
  });

  test("a player who is not an active visible player of the club is carried with a warning", async () => {
    await db.update(schema.players).set({ status: "former", isVisible: false }).where(eq(schema.players.id, data.players.senior));
    try {
      const shown = await plan(footballInput("2032", await sameTeamMoves(data.seasons.football)));
      const warned = shown.lines.filter((line) => line.warning !== null);
      assert.deepEqual(warned.map((line) => [line.playerId, line.warning]), [[data.players.senior, "nav aktīvs klubā, paslēpts mājaslapā"]]);
      assert.equal(shown.counts.create, 4);
    } finally {
      await db.update(schema.players).set({ status: "active", isVisible: true }).where(eq(schema.players.id, data.players.senior));
    }
  });
});

describe("refusals", () => {
  test("a changed screen is refused with nothing written", async () => {
    const input = footballInput("2028", await sameTeamMoves(data.seasons.football));
    const shown = await plan(input);
    const older = await rowOf(data.players.namesakeOlder, data.teams.footballU15, data.seasons.football);
    await db.update(schema.teamRosters).set({ number: 29 }).where(eq(schema.teamRosters.id, older.id));
    try {
      const mark = await journalMark();
      assert.deepEqual(await save(input, shown.version), { error: OUTDATED_PLAN_MESSAGE });
      assert.equal(await seasonNamed(data.sports.football, "2028"), undefined);
      assert.deepEqual(await journalSince(mark), []);
      // A new check shows the new number and may then be saved.
      const fresh = await plan(input);
      assert.equal(fresh.lines.find((line) => line.playerId === data.players.namesakeOlder)!.carried!.number, 29);
    } finally {
      await db.update(schema.teamRosters).set({ number: 9 }).where(eq(schema.teamRosters.id, older.id));
    }
  });

  test("a target-season row marked 'aizgājis' between the check and the save is refused", async () => {
    const draft = await ensureDraft();
    const input = { sportId: data.sports.football, season: { kind: "draft", seasonId: draft.id }, moves: await sameTeamMoves(data.seasons.football) };
    const shown = await plan(input);
    const row = await rowOf(data.players.senior, data.teams.main, draft.id);
    await db.update(schema.teamRosters).set({ hasLeft: true }).where(eq(schema.teamRosters.id, row.id));
    try {
      const mark = await journalMark();
      assert.deepEqual(await save(input, shown.version), { error: OUTDATED_PLAN_MESSAGE });
      assert.deepEqual(await journalSince(mark), []);
    } finally {
      await db.update(schema.teamRosters).set({ hasLeft: false }).where(eq(schema.teamRosters.id, row.id));
    }
  });

  test("a row that left the roster after the check is refused", async () => {
    const rows = (await rosterOf(data.seasons.football)).filter((row) => !row.hasLeft);
    const input = footballInput("2028", rows.map((row) => ({ rowId: row.id, targetTeamId: row.teamId })));
    const shown = await plan(input);
    await db.update(schema.teamRosters).set({ hasLeft: true }).where(eq(schema.teamRosters.id, rows[0].id));
    try {
      const result = await save(input, shown.version);
      assert.ok("error" in result);
      assert.match(result.error, /sastāvs ir mainījies/i);
      assert.equal(await seasonNamed(data.sports.football, "2028"), undefined);
    } finally {
      await db.update(schema.teamRosters).set({ hasLeft: false }).where(eq(schema.teamRosters.id, rows[0].id));
    }
  });

  test("a row that appeared after the screen was drawn (no answer for it) is refused, not dropped", async () => {
    const [extra] = await db.insert(schema.teamRosters).values({
      playerId: data.players.goalkeeper, teamId: data.teams.main, seasonId: data.seasons.football, createdAt: Date.now(),
    }).returning();
    try {
      const rows = (await rosterOf(data.seasons.football)).filter((row) => !row.hasLeft && row.id !== extra.id);
      const result = await previewNewSeason(footballInput("2033", rows.map((row) => ({ rowId: row.id, targetTeamId: row.teamId }))));
      assert.ok("error" in result);
      assert.match(result.error, /sastāvs ir mainījies/i);
    } finally {
      await db.delete(schema.teamRosters).where(eq(schema.teamRosters.id, extra.id));
    }
  });

  test("a sport without a current season has nothing to carry", async () => {
    const [sport] = await db.insert(schema.sports).values({ key: "beach", name: "Pludmales futbols", createdAt: Date.now() }).returning();
    const result = await previewNewSeason({ sportId: sport.id, season: { kind: "new", name: "2027" }, moves: [] });
    assert.deepEqual(result, { error: NO_CURRENT_SEASON_MESSAGE });
  });

  test("the current season or an older one cannot be the target; neither can a team of another sport", async () => {
    const sameAsCurrent = await previewNewSeason(footballInput("2026", await sameTeamMoves(data.seasons.football)));
    assert.ok("error" in sameAsCurrent);
    assert.match(sameAsCurrent.error, /nav melnraksts/);
    const current = await previewNewSeason({ sportId: data.sports.football, season: { kind: "draft", seasonId: data.seasons.football }, moves: [] });
    assert.ok("error" in current);
    const [older] = await db.insert(schema.seasons).values({ sportId: data.sports.football, name: "2019", sortOrder: 2019, createdAt: Date.now() }).returning();
    const olderResult = await previewNewSeason({ sportId: data.sports.football, season: { kind: "draft", seasonId: older.id }, moves: await sameTeamMoves(data.seasons.football) });
    assert.ok("error" in olderResult);
    assert.match(olderResult.error, /nav melnraksts/);

    const rows = (await rosterOf(data.seasons.football)).filter((row) => !row.hasLeft);
    const foreign = await previewNewSeason(footballInput("2029", rows.map((row, index) => ({ rowId: row.id, targetTeamId: index === 0 ? data.teams.futsalU15 : row.teamId }))));
    assert.deepEqual(foreign, { error: "Mērķa komanda nav atrasta šajā sporta veidā." });
    const broken = await previewNewSeason({ sportId: data.sports.football, season: { kind: "new", name: " " }, moves: [] });
    assert.ok("error" in broken);
  });

  test("a plan where nobody moves counts every row as skipped", async () => {
    const rows = (await rosterOf(data.seasons.football)).filter((row) => !row.hasLeft);
    const shown = await buildWizardPlan(db, footballInput("2030", rows.map((row) => ({ rowId: row.id, targetTeamId: null }))) as never);
    assert.deepEqual([shown.lines.length, shown.skipped], [0, rows.length]);
  });
});

describe("making the draft current", () => {
  test("Sākums hints at a draft season with rosters until it is current", async () => {
    const season = await ensureDraft();
    const hint = (await loadAttention()).hints.find((group) => group.key === "draftSeason");
    assert.ok(hint?.items.some((item) => item.key === String(season.id)));
    assert.match(hint!.items.find((item) => item.key === String(season.id))!.text, /melnraksts ar sastāviem/);
  });

  test("the warning names active teams without a roster; the switch is journaled as the admin", async () => {
    const season = await ensureDraft();
    await insertTeam({ sportId: data.sports.football, name: "U19", sort: 3 });
    const mark = await journalMark();
    const result = await makeSeasonCurrent(data.sports.football, season.id, by);
    assert.deepEqual(result, { ok: { emptyTeams: ["U19"] } });
    const [sport] = await db.select().from(schema.sports).where(eq(schema.sports.id, data.sports.football));
    assert.equal(sport.currentSeasonId, season.id);
    const journal = await journalSince(mark);
    assert.deepEqual(journalSummary(journal), ["sports update"]);
    assert.equal(journal[0].actor, "admin");
    assert.ok(!(await loadAttention()).hints.find((group) => group.key === "draftSeason")?.items.some((item) => item.key === String(season.id)));
    // The old season is now a past season: its rows are still there.
    assert.equal((await rosterOf(data.seasons.football)).length > 0, true);
    assert.deepEqual(await makeSeasonCurrent(data.sports.football, season.id, by), { error: "Šī sezona jau ir pašreizējā." });
    // And it cannot be switched back to: only a draft may become current.
    const back = await makeSeasonCurrent(data.sports.football, data.seasons.football, by);
    assert.ok("error" in back);
    assert.match(back.error, /tikai melnraksta sezona/);
  });

  test("a season of another sport and a broken id are refused", async () => {
    const result = await makeSeasonCurrent(data.sports.football, data.seasons.futsal, by);
    assert.deepEqual(result, { error: "Sezona nav atrasta šajā sporta veidā." });
    const broken = await makeSeasonCurrent(data.sports.football, 1.5, by);
    assert.ok("error" in broken);
  });
});
