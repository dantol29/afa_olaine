// Acceptance, criterion 11: one example per requirement, written with the admin's own saves and read with the data
// functions of the public pages and admin screens. The namesake cases that need a sync run are in
// acceptance-director-sync.test.ts. Every name is invented; U-ages and teams are the dataset's plus those added here.
import assert from "node:assert/strict";
import { before, describe, test } from "node:test";

import { load } from "cheerio";
import { and, eq } from "drizzle-orm";
import { renderToStaticMarkup } from "react-dom/server";

import { createEntry } from "@/app/admin/(protected)/cempionati/entry-writes";
import { previewEntryRoster, saveEntryRoster } from "@/app/admin/(protected)/cempionati/entry-roster-writes";
import { saveChampionship } from "@/app/admin/(protected)/cempionati/championship-writes";
import { addRosterPlayer, saveRosterRow } from "@/app/admin/(protected)/komandas/roster-writes";
import { saveTeam } from "@/app/admin/(protected)/komandas/team-writes";
import AdminSeasonsPage from "@/app/admin/(protected)/sezonas/page";
import { makeSeasonCurrent, previewNewSeason, saveNewSeason } from "@/app/admin/(protected)/sezonas/season-wizard-writes";
import { saveSport } from "@/app/admin/(protected)/sezonas/sport-writes";
import { createFriendlyEntry, saveGame } from "@/app/admin/(protected)/speles/game-writes";
import { saveGameEvent, saveLineupRow } from "@/app/admin/(protected)/speles/protocol-writes";
import { savePlayer } from "@/app/admin/(protected)/speletaji/player-writes";
import { addPosition, saveRole, saveStaff } from "@/app/admin/(protected)/vadiba/staff-writes";
import * as schema from "@/db/schema";
import { loadSportsOverview, loadTeamList } from "@/lib/admin-club-data";
import { loadGameCard } from "@/lib/admin-games-data";
import { loadTeamRoster } from "@/lib/admin-player-data";
import { toDateKey } from "@/lib/calendar";
import type { Answers, RosterPlan } from "@/lib/preview/roster-plan";
import { loadPlayerProfile, loadStaffProfile } from "@/lib/public-profile-data";
import { loadAcademyTeams, loadFutsalTeams, loadMainTeam, loadPhotoUrls } from "@/lib/public-team-data";
import { getScheduleCards } from "@/lib/schedule-server";

import { pngFile } from "./admin-content";
import { type Dataset, insertDataset } from "./dataset";
import { applySchema, db } from "./db";
import { formData } from "./form";

const afterCommit = () => {};
const MS_PER_DAY = 24 * 60 * 60 * 1000;
const STADIUM = "Olaines pilsētas stadions";

let data: Dataset;

before(async () => {
  await applySchema();
  data = await insertDataset(db);
});

function done<T>(result: { ok: T } | { error: string } | object): T {
  assert.ok("ok" in result, JSON.stringify(result));
  return (result as { ok: T }).ok;
}

const newPlayer = async (name: string, birthdate: string, fields: Record<string, string | File> = {}) =>
  done<{ id: number }>(await savePlayer(null, formData({ name, birthdate, status: "active", isVisible: "on", ...fields }), afterCommit)).id;

const newTeam = async (sportId: number, name: string) =>
  done<{ id: number }>(await saveTeam(null, formData({ name, sportId: String(sportId), gender: "male", sort: "5", isActive: "on" }), afterCommit)).id;

const newEntry = async (championshipId: number, name: string) =>
  done<{ id: number }>(await createEntry(championshipId, formData({ name }), afterCommit)).id;

async function rosterRow(playerId: number, teamId: number, seasonId: number) {
  const [row] = await db.select().from(schema.teamRosters).where(and(
    eq(schema.teamRosters.playerId, playerId), eq(schema.teamRosters.teamId, teamId), eq(schema.teamRosters.seasonId, seasonId),
  ));
  return row;
}

/** A manual game a few weeks ahead or behind today, with one goal of the player put into its line-up first. */
async function gameWithGoal(championshipId: number, entryId: number, playerId: number, dayOffset: number) {
  const date = toDateKey(new Date(Date.now() + dayOffset * MS_PER_DAY));
  const game = done<{ id: number }>(await saveGame(null, formData({
    championshipId: String(championshipId), homeKind: "entry", homeEntryId: String(entryId), awayKind: "opponent",
    awayOpponentId: String(data.opponents.paraugciems), date, startTime: "12:00", venue: STADIUM, status: "normal",
    homeScore: "1", awayScore: "0",
  }), afterCommit));
  done(await saveLineupRow(game.id, formData({ side: "home", playerId: String(playerId) }), afterCommit));
  done(await saveGameEvent(game.id, null, formData({ kind: "goal", side: "home", playerId: String(playerId), minute: "10" }), afterCommit));
  return game.id;
}

describe("criterion 11.1: namesakes typed into an entry by the admin", () => {
  const name = "Rihards Dvīnis";
  const options = { positionLetters: false, firstNumberIsRow: false };
  const created = (birthdate: string) => ({ kind: "new" as const, name, birthdate, status: "external" as const, approximateDate: false });
  const rosterIds = async (entryId: number) =>
    (await db.select().from(schema.entryRosters).where(eq(schema.entryRosters.entryId, entryId))).map((row) => row.playerId);

  async function save(entryId: number, text: string, answer: (plan: RosterPlan) => Answers) {
    const input = { kind: "paste", text, options };
    const plan = done<RosterPlan>(await previewEntryRoster(entryId, input));
    const versions = Object.fromEntries(plan.rows.map((row) => [row.key, row.version]));
    done(await saveEntryRoster(entryId, { input, answers: answer(plan), versions }, afterCommit));
    return plan;
  }

  test("two new people with one name in one entry are two records", async () => {
    const entryId = await newEntry(data.championships.league, "AFA Olaine-D1");
    await save(entryId, `${name} Nr 7\n${name} Nr 8`, (plan) => ({
      [plan.rows[0].key]: created("01.02.2012"), [plan.rows[1].key]: created("03.04.2012"),
    }));
    const ids = await rosterIds(entryId);
    assert.equal(new Set(ids).size, 2);
    for (const id of ids) assert.equal((await db.select().from(schema.players).where(eq(schema.players.id, id)))[0].name, name);
  });

  test("one already in the entry and a new guest with his name are two people", async () => {
    const own = await newPlayer("Ralfs Dvīnis", "05.05.2012");
    const entryId = await newEntry(data.championships.league, "AFA Olaine-D2");
    await save(entryId, "Ralfs Dvīnis 05.05.2012", () => ({}));
    assert.deepEqual(await rosterIds(entryId), [own]);

    const plan = await save(entryId, "Ralfs Dvīnis 06.06.2011", (shown) => ({
      [shown.rows[0].key]: { kind: "new", name: "Ralfs Dvīnis", birthdate: "06.06.2011", status: "external", approximateDate: false },
    }));
    assert.deepEqual([plan.rows[0].autoPlayerId, plan.rows[0].candidates.map((candidate) => candidate.id)], [null, [own]], "asked, not picked");
    const ids = await rosterIds(entryId);
    assert.equal(ids.length, 2);
    assert.equal(new Set(ids).size, 2);
    assert.ok(ids.includes(own));
  });
});

describe("criterion 11.2: number, position and photo per team and in the profile", () => {
  test("main team: roster photo and No 14; futsal U17: no number, own position; profile: main number and photo; fallback", async () => {
    const id = await newPlayer("Dāvis Divsporti", "07.07.2009", { number: "9", position: "Uzbrucējs", photo: pngFile() });
    const [player] = await db.select().from(schema.players).where(eq(schema.players.id, id));
    const mainPhoto = (await loadPhotoUrls([player.photoId])).get(player.photoId!)!;
    const futsalU17 = await newTeam(data.sports.futsal, "U17");

    done(await addRosterPlayer(data.teams.main, data.seasons.football, id, afterCommit));
    const mainRow = await rosterRow(id, data.teams.main, data.seasons.football);
    done(await saveRosterRow(mainRow.id, formData({ number: "14", position: "Aizsargs", photo: pngFile(600, 800, "forma.png") }), afterCommit));
    done(await addRosterPlayer(futsalU17, data.seasons.futsal, id, afterCommit));
    done(await saveRosterRow((await rosterRow(id, futsalU17, data.seasons.futsal)).id, formData({ number: "", position: "Pussargs" }), afterCommit));

    const mainCard = async () => (await loadMainTeam())?.players.find((card) => card.id === id);
    const rosterPhoto = (await mainCard())!.photoUrl;
    assert.ok(rosterPhoto && rosterPhoto !== mainPhoto, "the main team page shows the roster photo");
    assert.equal((await mainCard())!.number, 14);

    const futsalCard = (await loadFutsalTeams()).find((team) => team.id === futsalU17)?.players.find((card) => card.id === id);
    assert.deepEqual([futsalCard?.number, futsalCard?.position], [null, "Pussargs"]);

    const profile = await loadPlayerProfile(id);
    assert.deepEqual([profile?.number, profile?.photoUrl], [9, mainPhoto]);

    done(await saveRosterRow(mainRow.id, formData({ number: "14", position: "Aizsargs", removePhoto: "on" }), afterCommit));
    assert.equal((await mainCard())!.photoUrl, mainPhoto, "without a roster photo the main photo is shown");
  });
});

describe("criterion 11.3: two roles of one person", () => {
  test("head coach of the main team and coach of U17: each team page its own role, the profile lists both", async () => {
    const u17 = await newTeam(data.sports.football, "U17 trenēšana");
    const coachRole = done<{ id: number }>(await saveRole(null, formData({ name: "Treneris", sortOrder: "5" }), afterCommit)).id;
    const person = done<{ id: number }>(await saveStaff(null, formData({ name: "Valdis Divamatis", status: "active", isVisible: "on" }), afterCommit)).id;
    done(await addPosition(person, formData({ roleId: String(data.roles.headCoach), teamId: String(data.teams.main) }), afterCommit));
    done(await addPosition(person, formData({ roleId: String(coachRole), teamId: String(u17) }), afterCommit));

    const roleOn = (staff: { id: number; role: string }[] | undefined) => staff?.find((card) => card.id === person)?.role;
    assert.equal(roleOn((await loadMainTeam())?.staff), "Galvenais treneris");
    assert.equal(roleOn((await loadAcademyTeams()).find((team) => team.id === u17)?.staff), "Treneris");
    assert.deepEqual((await loadStaffProfile(person))?.positions, [
      { team: "Pamatsastāvs", role: "Galvenais treneris" }, { team: "U17 trenēšana", role: "Treneris" },
    ]);
  });
});

describe("criterion 11.4: a main team for each sport", () => {
  test("both are set on their sport and shown on the admin sport screen; the site does not single out the futsal one", async () => {
    const adults = await newTeam(data.sports.futsal, "Futzāla pieaugušie");
    done(await saveSport(data.sports.futsal, formData({
      name: "Futzāls", mainTeamId: String(adults), currentSeasonId: String(data.seasons.futsal),
    }), afterCommit));
    done(await saveSport(data.sports.football, formData({
      name: "Futbols", mainTeamId: String(data.teams.main), currentSeasonId: String(data.seasons.football),
    }), afterCommit));

    const overview = await loadSportsOverview();
    assert.deepEqual(overview.map((sport) => [sport.key, sport.mainTeamId]), [["football", data.teams.main], ["futsal", adults]]);
    assert.deepEqual((await loadTeamList()).map((group) => group.teams.filter((team) => team.isMain).map((team) => team.id)), [[data.teams.main], [adults]]);

    const $ = load(renderToStaticMarkup(await AdminSeasonsPage()));
    const screen = (sportId: number) => $(`section[aria-labelledby="sport-${sportId}"]`).text();
    assert.match(screen(data.sports.football), /Pamatkomanda: Pamatsastāvs/);
    assert.match(screen(data.sports.futsal), /Pamatkomanda: Futzāla pieaugušie/);

    const futsal = await loadFutsalTeams();
    const shown = futsal.find((team) => team.id === adults)!;
    assert.deepEqual(Object.keys(shown).sort(), Object.keys(futsal[0]).sort(), "no mark of its own on /futzals");
    assert.notEqual(futsal[0].id, adults, "and not moved to the front");
  });
});

describe("criterion 11.5: goals of two championships of one season", () => {
  test("add up in the profile", async () => {
    const id = await newPlayer("Kristers Divturnīri", "08.08.2011");
    const cup = done<{ id: number }>(await saveChampionship(null, formData({
      name: "Parauga kauss", seasonId: String(data.seasons.football), playersPerSide: "11", periods: "2", periodMinutes: "35", isCurrent: "on",
    }), afterCommit)).id;
    const cupEntry = await newEntry(cup, "AFA Olaine kausā");

    await gameWithGoal(data.championships.league, data.entries.first, id, 21);
    assert.equal((await loadPlayerProfile(id))?.goals, 1);
    await gameWithGoal(cup, cupEntry, id, 22);
    assert.equal((await loadPlayerProfile(id))?.goals, 2);
  });
});

describe("criterion 11.7: a friendly game with a goal", () => {
  test("is «Draudzības spēle» in the calendar, has the goal in its protocol and is not added to the total", async () => {
    const id = await newPlayer("Toms Draudzīgais", "09.09.2011");
    const friendlies = done<{ id: number }>(await saveChampionship(null, formData({
      name: "Pārbaudes spēles 2026", seasonId: String(data.seasons.football), playersPerSide: "11", periods: "2", periodMinutes: "35",
      isFriendly: "on", isCurrent: "on",
    }), afterCommit)).id;
    const entry = done<{ id: number }>(await createFriendlyEntry(friendlies, formData({ name: "AFA Olaine pārbaudē" }), afterCommit)).id;
    await gameWithGoal(data.championships.league, data.entries.first, id, 24);
    const gameId = await gameWithGoal(friendlies, entry, id, 23);

    const card = (await getScheduleCards(new Date())).entries.find((item) => item.kind === "game" && item.game.id === gameId);
    assert.ok(card?.kind === "game");
    assert.equal(card.game.league, "Draudzības spēle");

    const protocol = await loadGameCard(gameId);
    assert.deepEqual(protocol?.events.map((event) => [event.kind, event.playerId]), [["goal", id]]);
    assert.equal((await loadPlayerProfile(id))?.goals, 1, "the league goal only");
  });
});

// Last: it makes another football season current for the whole file.
describe("criterion 11.6: from U15 to U17 with a new season", () => {
  test("U17 on the site in the new season; the past season in the admin still has him in U15", async () => {
    const id = await newPlayer("Emīls Pārcēlājs", "10.10.2010");
    const u17 = await newTeam(data.sports.football, "U17");
    done(await addRosterPlayer(data.teams.footballU15, data.seasons.football, id, afterCommit));

    const current = await db.select().from(schema.teamRosters).where(eq(schema.teamRosters.seasonId, data.seasons.football));
    const input = {
      sportId: data.sports.football, season: { kind: "new", name: "2027" },
      moves: current.filter((row) => !row.hasLeft).map((row) => ({ rowId: row.id, targetTeamId: row.playerId === id ? u17 : row.teamId })),
    };
    const plan = done<{ version: string }>(await previewNewSeason(input));
    done(await saveNewSeason({ input, version: plan.version }, afterCommit));
    const [season] = await db.select().from(schema.seasons).where(and(eq(schema.seasons.sportId, data.sports.football), eq(schema.seasons.name, "2027")));
    done(await makeSeasonCurrent(data.sports.football, season.id, afterCommit));

    const teamsOnSite = (await loadAcademyTeams()).filter((team) => team.players.some((card) => card.id === id)).map((team) => team.id);
    assert.deepEqual(teamsOnSite, [u17]);

    const adminRoster = async (teamId: number, seasonId: number | null) =>
      (await loadTeamRoster(teamId, data.sports.football, seasonId)).rows.map((row) => row.player.id);
    assert.ok((await adminRoster(data.teams.footballU15, data.seasons.football)).includes(id), "past season: still in U15");
    assert.ok(!(await adminRoster(u17, data.seasons.football)).includes(id), "past season: not in U17");
    assert.ok((await adminRoster(u17, null)).includes(id), "the admin opens on the new season");
    assert.ok(!(await adminRoster(data.teams.footballU15, null)).includes(id));
  });
});
