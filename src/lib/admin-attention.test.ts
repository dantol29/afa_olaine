import assert from "node:assert/strict";
import { before, describe, test } from "node:test";

import { eq, inArray } from "drizzle-orm";

import * as schema from "@/db/schema";
import { type AttentionGroup, ATTENTION_GROUP_LIMIT, countUrgentAttention, loadAttention, SCORELESS_LIST_LIMIT } from "@/lib/admin-attention";

import { saveChampionship } from "../app/admin/(protected)/cempionati/championship-writes";
import { applySchema, db } from "../../test/db";
import { formData } from "../../test/form";
import { type Dataset, insertDataset } from "../../test/dataset";

// The home's warnings and hints on the invented dataset: each rule shows what it should and leaves out what its
// exception says. Every test makes its own rows and removes them, so the checks do not see each other.

const AT = Date.UTC(2026, 0, 1);
/** Before the dataset's second game (13 June): that game is still to come. */
const BEFORE_DERBY = Date.UTC(2026, 5, 1, 12);
/** After every game of the dataset. */
const AFTER_ALL = Date.UTC(2027, 0, 1, 12);

let data: Dataset;
let sessionGames: number[] = [];

before(async () => {
  await applySchema();
  data = await insertDataset(db);
});

async function addGame(values: Partial<typeof schema.games.$inferInsert> = {}) {
  const [game] = await db.insert(schema.games).values({
    homeEntryId: data.entries.first, awayOpponentId: data.opponents.paraugciems, venueId: data.venues.stadium,
    date: "2026-05-20", startTime: "18:00", createdAt: AT, ...values,
  }).returning();
  sessionGames.push(game.id);
  return game;
}

async function removeAddedGames() {
  if (sessionGames.length === 0) return;
  await db.delete(schema.gameEvents).where(inArray(schema.gameEvents.gameId, sessionGames));
  await db.delete(schema.gameLineups).where(inArray(schema.gameLineups.gameId, sessionGames));
  await db.delete(schema.games).where(inArray(schema.games.id, sessionGames));
  sessionGames = [];
}

const goal = (gameId: number, values: Partial<typeof schema.gameEvents.$inferInsert> = {}) =>
  db.insert(schema.gameEvents).values({ gameId, kind: "goal", side: "home", createdAt: AT, ...values });

const group = (groups: AttentionGroup[], key: string) => groups.find((candidate) => candidate.key === key);
const hrefs = (found: AttentionGroup | undefined) => found?.items.flatMap((item) => item.links.map((link) => link.href)) ?? [];

describe("warnings", () => {
  test("the dataset itself has none: its second game is still to come and its first has a score that matches", async () => {
    const attention = await loadAttention(BEFORE_DERBY);
    assert.deepEqual(attention.warnings, []);
    assert.deepEqual(attention.gamesWithoutScore, []);
  });

  test("goals in the protocol differ from the score; a technical game and a game without a score are left out", async () => {
    const mismatch = await addGame({ homeScore: 3, awayScore: 0 });
    await goal(mismatch.id);
    const technical = await addGame({ homeScore: 3, awayScore: 0, status: "technical", date: "2026-05-21" });
    await goal(technical.id);
    const noScore = await addGame({ date: "2026-05-22" });
    await goal(noScore.id);

    const found = group((await loadAttention(BEFORE_DERBY)).warnings, "goals");
    assert.deepEqual(hrefs(found), [`/admin/speles/${mismatch.id}`]);
    assert.match(found!.items[0].text, /vārti 1:0, rezultāts 3:0/);
    await removeAddedGames();
  });

  test("an event player who is not in the lineup, only when the game has a lineup", async () => {
    const withLineup = await addGame({ homeScore: 1, awayScore: 0 });
    await db.insert(schema.gameLineups).values({ gameId: withLineup.id, side: "home", playerId: data.players.goalkeeper, createdAt: AT });
    await goal(withLineup.id, { playerId: data.players.senior });
    const withoutLineup = await addGame({ homeScore: 1, awayScore: 0, date: "2026-05-21" });
    await goal(withoutLineup.id, { playerId: data.players.senior });

    const found = group((await loadAttention(BEFORE_DERBY)).warnings, "outside");
    assert.deepEqual(hrefs(found), [`/admin/speles/${withLineup.id}`]);
    assert.match(found!.items[0].text, /Mārtiņš Testiņš ir notikumos, bet nav spēles sastāvā/);
    await removeAddedGames();
  });

  test("an event on the other side than its player's lineup side; an own goal is not checked", async () => {
    const game = await addGame({ homeScore: 0, awayScore: 1 });
    await db.insert(schema.gameLineups).values({ gameId: game.id, side: "home", playerId: data.players.goalkeeper, createdAt: AT });
    await goal(game.id, { side: "away", playerId: data.players.goalkeeper });
    const ownGoalGame = await addGame({ homeScore: 0, awayScore: 1, date: "2026-05-21" });
    await db.insert(schema.gameLineups).values({ gameId: ownGoalGame.id, side: "home", playerId: data.players.goalkeeper, createdAt: AT });
    await goal(ownGoalGame.id, { kind: "own_goal", side: "away", playerId: data.players.goalkeeper });

    const found = group((await loadAttention(BEFORE_DERBY)).warnings, "side");
    assert.deepEqual(hrefs(found), [`/admin/speles/${game.id}`]);
    assert.ok(!hrefs(group((await loadAttention(BEFORE_DERBY)).warnings, "goals")).includes(`/admin/speles/${ownGoalGame.id}`), "the own goal counts for the score");
    await removeAddedGames();
  });

  test("a game and an event at one venue clash only while still to come; another venue does not", async () => {
    const [otherVenue] = await db.insert(schema.venues).values({ name: "Cita halle", createdAt: AT }).returning();
    const first = await addGame({ date: "2026-07-01", startTime: "10:00" });
    const second = await addGame({ date: "2026-07-01", startTime: "10:30", homeEntryId: data.entries.second });
    const elsewhere = await addGame({ date: "2026-07-01", startTime: "10:30", venueId: otherVenue.id });
    const [event] = await db.insert(schema.events).values({
      title: "Kluba sapulce", date: "2026-07-01", startTime: "11:00", endTime: "12:00", venueId: data.venues.stadium, createdAt: AT,
    }).returning();

    const found = group((await loadAttention(BEFORE_DERBY)).warnings, "venue");
    const all = hrefs(found);
    assert.ok(all.includes(`/admin/speles/${first.id}`) && all.includes(`/admin/speles/${second.id}`), "the two games");
    assert.ok(all.includes(`/admin/events/${event.id}`), "the event");
    assert.ok(!all.includes(`/admin/speles/${elsewhere.id}`), "another venue is another place");

    const afterwards = group((await loadAttention(AFTER_ALL)).warnings, "venue");
    assert.equal(afterwards, undefined, "games that have been played no longer clash");
    await db.delete(schema.events).where(eq(schema.events.id, event.id));
    await removeAddedGames();
    await db.delete(schema.venues).where(eq(schema.venues.id, otherVenue.id));
  });

  test("an entry whose linked team plays another sport than the championship", async () => {
    await db.insert(schema.entryTeams).values({ entryId: data.entries.first, teamId: data.teams.futsalU15 });
    const found = group((await loadAttention(BEFORE_DERBY)).warnings, "sport");
    assert.deepEqual(hrefs(found), [`/admin/cempionati/pieteikums/${data.entries.first}`]);
    assert.match(found!.items[0].text, /AFA Olaine.*U15/);
    await db.delete(schema.entryTeams).where(eq(schema.entryTeams.teamId, data.teams.futsalU15));
  });

  test("a long block is cut with the number left out", async () => {
    for (let index = 0; index < ATTENTION_GROUP_LIMIT + 3; index++) {
      const game = await addGame({ homeScore: 5, awayScore: 0, date: `2026-05-${String(1 + (index % 28)).padStart(2, "0")}` });
      await goal(game.id);
    }
    const found = group((await loadAttention(BEFORE_DERBY)).warnings, "goals")!;
    assert.equal(found.items.length, ATTENTION_GROUP_LIMIT);
    assert.equal(found.hiddenCount, 3);
    await removeAddedGames();
  });
});

describe("hints", () => {
  test("a player in no roster of a current season; a former player is not listed", async () => {
    const [lonely] = await db.insert(schema.players).values({ name: "Vientuļais Spēlētājs", birthdate: "2013-03-03", status: "active", isVisible: true, createdAt: AT }).returning();
    const [former] = await db.insert(schema.players).values({ name: "Bijušais Spēlētājs", birthdate: "2000-03-03", status: "former", isVisible: true, createdAt: AT }).returning();
    const found = group((await loadAttention(BEFORE_DERBY)).hints, "withoutTeam");
    assert.deepEqual(hrefs(found), [`/admin/speletaji/${lonely.id}`]);
    // A roster row in an old season does not count as "in a team now".
    const [oldSeason] = await db.insert(schema.seasons).values({ sportId: data.sports.football, name: "2020", createdAt: AT }).returning();
    await db.insert(schema.teamRosters).values({ playerId: lonely.id, teamId: data.teams.footballU15, seasonId: oldSeason.id, createdAt: AT });
    assert.deepEqual(hrefs(group((await loadAttention(BEFORE_DERBY)).hints, "withoutTeam")), [`/admin/speletaji/${lonely.id}`]);
    await db.insert(schema.teamRosters).values({ playerId: lonely.id, teamId: data.teams.main, seasonId: data.seasons.football, createdAt: AT });
    assert.equal(group((await loadAttention(BEFORE_DERBY)).hints, "withoutTeam"), undefined);
    await db.update(schema.teamRosters).set({ hasLeft: true }).where(eq(schema.teamRosters.playerId, lonely.id));
    assert.deepEqual(hrefs(group((await loadAttention(BEFORE_DERBY)).hints, "withoutTeam")), [`/admin/speletaji/${lonely.id}`], "a row marked aizgājis is not a team");
    await db.delete(schema.teamRosters).where(eq(schema.teamRosters.playerId, lonely.id));
    await db.delete(schema.players).where(inArray(schema.players.id, [lonely.id, former.id]));
    await db.delete(schema.seasons).where(eq(schema.seasons.id, oldSeason.id));
  });

  test("namesakes are listed together with their birthdates", async () => {
    const found = group((await loadAttention(BEFORE_DERBY)).hints, "namesakes")!;
    assert.equal(found.items.length, 1);
    assert.deepEqual(found.items[0].links.map((link) => link.href).sort(), [
      `/admin/speletaji/${data.players.namesakeOlder}`, `/admin/speletaji/${data.players.namesakeYounger}`,
    ].sort());
    assert.match(found.items[0].text, /Pēteris Paraugs/);
  });

  test("'also a player' with another name or birthdate; the same data and an empty staff birthdate are not a difference", async () => {
    const [different] = await db.insert(schema.staff).values({ name: "Pēteris Paraugs-Trenerītis", birthdate: "2011-03-14", status: "active", isVisible: true, playerId: data.players.namesakeOlder, createdAt: AT }).returning();
    const [same] = await db.insert(schema.staff).values({ name: "Kārlis Izdomātais", birthdate: null, status: "active", isVisible: true, playerId: data.players.goalkeeper, createdAt: AT }).returning();
    const found = group((await loadAttention(BEFORE_DERBY)).hints, "staffPlayer");
    assert.deepEqual(hrefs(found), [`/admin/vadiba/${different.id}`, `/admin/speletaji/${data.players.namesakeOlder}`]);
    assert.ok(!hrefs(found).includes(`/admin/vadiba/${same.id}`));
    await db.delete(schema.staff).where(inArray(schema.staff.id, [different.id, same.id]));
  });

  test("a current championship with games and none to come; a cancelled game does not count, a postponed one is still to come", async () => {
    assert.equal(group((await loadAttention(BEFORE_DERBY)).hints, "finished"), undefined, "the second game is still to come");
    const found = group((await loadAttention(AFTER_ALL)).hints, "finished");
    assert.deepEqual(hrefs(found), [`/admin/cempionati/${data.championships.league}`]);

    await addGame({ status: "postponed", date: "2026-12-01" });
    assert.equal(group((await loadAttention(AFTER_ALL)).hints, "finished"), undefined, "a postponed game is still to come");
    await removeAddedGames();
    await db.update(schema.championships).set({ isCurrent: false }).where(eq(schema.championships.id, data.championships.league));
    assert.deepEqual((await loadAttention(AFTER_ALL)).hints.filter((candidate) => candidate.key === "finished"), [], "not current: nothing to remind");
    await db.update(schema.championships).set({ isCurrent: true }).where(eq(schema.championships.id, data.championships.league));
  });
});

describe("played games without a score", () => {
  test("only played ones, latest first; cancelled, upcoming and scored games are not listed", async () => {
    const older = await addGame({ date: "2026-05-15" });
    const newer = await addGame({ date: "2026-05-25" });
    await addGame({ date: "2026-05-26", status: "cancelled" });
    await addGame({ date: "2026-05-27", homeScore: 1, awayScore: 1 });
    const list = (await loadAttention(BEFORE_DERBY)).gamesWithoutScore;
    assert.deepEqual(list.map((game) => game.id), [newer.id, older.id]);
    assert.equal(list[0].title, "AFA Olaine — FK Paraugciems");
    assert.equal(list[0].championship, "Parauga līga U15");
    assert.ok(!(await loadAttention(BEFORE_DERBY)).gamesWithoutScore.some((game) => game.id === data.games.derby), "the second game is still to come");
    assert.ok((await loadAttention(AFTER_ALL)).gamesWithoutScore.some((game) => game.id === data.games.derby));
    await removeAddedGames();
  });

  test("a postponed game waits for no score and takes no venue time", async () => {
    const postponed = await addGame({ status: "postponed" });
    await addGame({ homeScore: 1, awayScore: 0 });
    const attention = await loadAttention(BEFORE_DERBY);
    assert.ok(!attention.gamesWithoutScore.some((game) => game.id === postponed.id));
    const future = await loadAttention(Date.UTC(2026, 4, 1));
    assert.equal(group(future.warnings, "venue"), undefined);
    await removeAddedGames();
  });

  test("a championship that keeps no score is neither listed nor counted in the menu", async () => {
    const waiting = await addGame({ date: "2026-05-15" });
    const before = await countUrgentAttention(BEFORE_DERBY);
    assert.ok((await loadAttention(BEFORE_DERBY)).gamesWithoutScore.some((game) => game.id === waiting.id));
    const [championship] = await db.select().from(schema.championships).where(eq(schema.championships.id, data.championships.league));
    const save = (isScoreless: boolean) => saveChampionship(championship.id, formData({
      name: championship.name, seasonId: String(championship.seasonId), playersPerSide: "11", periods: "2", periodMinutes: "35", sortOrder: "1",
      isCurrent: "on", ...(isScoreless ? { isScoreless: "on" } : {}),
    }), () => {});
    const saved = await save(true);
    assert.ok("ok" in saved, JSON.stringify(saved));
    const attention = await loadAttention(BEFORE_DERBY);
    assert.deepEqual(attention.gamesWithoutScore, []);
    assert.equal(attention.hiddenScorelessCount, 0);
    assert.equal(await countUrgentAttention(BEFORE_DERBY), before - 1);
    assert.ok("ok" in await save(false));
    assert.equal(await countUrgentAttention(BEFORE_DERBY), before);
    await removeAddedGames();
  });

  test("the list is cut at SCORELESS_LIST_LIMIT and the rest is counted", async () => {
    for (let index = 0; index < SCORELESS_LIST_LIMIT + 2; index++) await addGame({ date: `2026-04-${String(1 + (index % 28)).padStart(2, "0")}`, startTime: `${String(8 + Math.floor(index / 28)).padStart(2, "0")}:00` });
    const attention = await loadAttention(BEFORE_DERBY);
    assert.equal(attention.gamesWithoutScore.length, SCORELESS_LIST_LIMIT);
    assert.equal(attention.hiddenScorelessCount, 2);
    await removeAddedGames();
  });
});
