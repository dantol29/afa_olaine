import assert from "node:assert/strict";
import { beforeEach, describe, test } from "node:test";

import { eq } from "drizzle-orm";

import * as schema from "@/db/schema";
import { violaCalendarPath } from "@/lib/sync/parsers/viola/calendar";
import { OUR_TEAM_MISSING_TEXT } from "@/lib/sync/pipeline";
import { START } from "@/lib/sync/run/run-test-support";
import { withWrite } from "@/lib/write/audit-write";
import { CLUBS, PEOPLE } from "../../../test/sync-database";
import { lffListPageUrl, lffTeamPage, type PageGame, type PageReport } from "../../../test/sync-pages";
import {
  auditRows, createSyncWorld, dumpData, gameRows, proposalRows, runOnce, runRows, setProtocol, setTeamPage, type SyncWorld,
} from "../../../test/sync-run";
import { BLACK_TEAM_URL, CID, ORANGE_TEAM_URL } from "../../../test/sync-database";
import { readSyncFixture } from "../../../test/sync-fixtures";
import { TEST_ADMIN_ID } from "../../../test/db";

// The pipeline end to end on invented LFF pages: read every connection, decide, write in the background. The clock is
// START (2026-06-01, 12:00 in Riga): game 9001 started the day before (inside the 48-hour window), 9002 and 9003 are
// ahead. Black and Orange are two of our entries in one championship; 9002 is their game against each other.

const played: PageGame = {
  id: "9001", date: "2026-05-31", time: "10:00", home: CLUBS.black, away: CLUBS.opponent, score: [2, 1], protocol: "/speles/game-9001/",
};
const shared: PageGame = { id: "9002", date: "2026-06-06", time: "11:00", home: CLUBS.black, away: CLUBS.orange, protocol: "/speles/game-9002/" };
const orangeOnly: PageGame = { id: "9003", date: "2026-06-07", time: "12:00", home: CLUBS.otherOpponent, away: CLUBS.orange, protocol: "/speles/game-9003/" };

const striker = { name: PEOPLE.striker.name, id: PEOPLE.striker.lffId };
const twoGoalsWithoutMinutes = [
  { side: "home" as const, kind: "goal" as const, minute: null, player: striker },
  { side: "home" as const, kind: "goal" as const, minute: null, player: striker },
  { side: "away" as const, kind: "goal" as const, minute: 60, player: { name: "Viesis Vārtnieks" } },
];

let world: SyncWorld;

const rosterRow = (person: { name: string; lffId: string; birthdate: string }) => ({ personId: person.lffId, name: person.name, birthDate: person.birthdate });
const BLACK_ROSTER = [rosterRow(PEOPLE.striker), rosterRow(PEOPLE.midfielder)];
const ORANGE_ROSTER = [rosterRow(PEOPLE.orangePlayer)];

/** Black's line-up with a captain and a goalkeeper, and the head coach (the dataset's only staff member). */
const COACH = "Andris Trenerītis";
const playedReport: PageReport = {
  home: [{ number: 1, name: PEOPLE.midfielder.name, goalkeeper: true }, { number: 9, name: PEOPLE.striker.name, captain: true }],
  away: [{ number: 5, name: "Viesis Vārtnieks", goalkeeper: true }],
  homeCoach: COACH, awayCoach: "Viesu Treneris",
};

function standardPages(target: SyncWorld) {
  setTeamPage(target, BLACK_TEAM_URL, CLUBS.black, [played, shared], BLACK_ROSTER);
  setTeamPage(target, ORANGE_TEAM_URL, CLUBS.orange, [shared, orangeOnly], ORANGE_ROSTER);
  setProtocol(target, played, twoGoalsWithoutMinutes, undefined, playedReport);
  setProtocol(target, shared, [], []);
  setProtocol(target, orangeOnly, [], []);
}

beforeEach(async () => {
  world = await createSyncWorld();
  world.harness.clock = START;
  standardPages(world);
});

describe("first run on new games", () => {
  test("creates the games with their links, score and protocol, all from the sync of the connection that saw them", async () => {
    const answer = await runOnce(world);
    assert.ok("runId" in answer);

    const created = (await gameRows(world.main)).filter((game) => ["2026-05-31", "2026-06-06", "2026-06-07"].includes(game.date));
    assert.equal(created.length, 3);
    const [first, derby, away] = created;
    assert.deepEqual([first.homeEntryId, first.awayOpponentId, first.homeScore, first.awayScore, first.startTime, first.venueId],
      [world.sync.entries.black, world.sync.opponents.main, 2, 1, "10:00", world.sync.venue]);
    assert.deepEqual([derby.homeEntryId, derby.awayEntryId, derby.homeScore], [world.sync.entries.black, world.sync.entries.orange, null]);
    assert.deepEqual([away.homeOpponentId, away.awayEntryId], [world.sync.opponents.other, world.sync.entries.orange]);

    const links = await world.main.select().from(schema.gameSources);
    assert.deepEqual(links.map((link) => [link.gameId, link.sourceId, link.externalId]).sort(), [
      [first.id, world.sync.sources.black, "9001"],
      [derby.id, world.sync.sources.black, "9002"],
      [derby.id, world.sync.sources.orange, "9002"],
      [away.id, world.sync.sources.orange, "9003"],
    ].sort(), "the shared game is one game with two links");

    // Requirement 12 without answers: two goals without a minute are two rows, both of the player found by number.
    const events = await world.main.select().from(schema.gameEvents).where(eq(schema.gameEvents.gameId, first.id));
    assert.deepEqual(events.map((event) => [event.side, event.playerId, event.playerName, event.minute]), [
      ["home", world.sync.players.striker, null, null],
      ["home", world.sync.players.striker, null, null],
      ["away", null, "Viesis Vārtnieks", 60],
    ]);
    // Line-ups and staff are kept for our side only.
    const lineups = await world.main.select().from(schema.gameLineups).where(eq(schema.gameLineups.gameId, first.id));
    assert.deepEqual(lineups.map((row) => [row.side, row.playerId, row.number, row.isCaptain, row.isGoalkeeper]).sort((a, b) => Number(a[2]) - Number(b[2])), [
      ["home", world.sync.players.midfielder, 1, false, true], ["home", world.sync.players.striker, 9, true, false],
    ]);
    const coaches = await world.main.select().from(schema.gameStaff).where(eq(schema.gameStaff.gameId, first.id));
    const [coach] = await world.main.select().from(schema.staff).where(eq(schema.staff.name, COACH));
    assert.deepEqual(coaches.map((row) => [row.side, row.staffId]), [["home", coach.id]]);

    const runs = await runRows(world.main);
    assert.deepEqual(runs.map((row) => [row.sourceId, row.status]), [
      [null, "success"], [world.sync.sources.black, "success"], [world.sync.sources.orange, "success"],
    ]);
    assert.equal(world.harness.resets, 1, "the caches are reset once, at the end");
    assert.equal(world.harness.sent.length, 0, "nothing to ask: no letter");
  });

  test("journal (requirement 6, background): every row is the sync's, with the connection and the game id of each part", async () => {
    const before = (await auditRows(world.main)).length;
    await runOnce(world);
    const rows = (await auditRows(world.main)).slice(before);
    assert.ok(rows.length > 0);
    assert.ok(rows.every((row) => row.actor === "sync"));
    const games = await gameRows(world.main);
    const derby = games.find((game) => game.date === "2026-06-06")!;
    const orangeGame = games.find((game) => game.date === "2026-06-07")!;
    // The connection with the smaller id writes a game both see; a game only Orange sees is Orange's.
    const gameRowsOf = (id: number) => rows.filter((row) => row.tableName === "games" && row.recordKey === String(id));
    assert.deepEqual(gameRowsOf(derby.id).map((row) => [row.action, row.actorSourceId]), [["create", world.sync.sources.black]]);
    assert.deepEqual(gameRowsOf(orangeGame.id).map((row) => [row.action, row.actorSourceId]), [["create", world.sync.sources.orange]]);
    for (const row of rows.filter((candidate) => ["game_sources", "game_events", "game_referees"].includes(candidate.tableName))) {
      assert.ok(JSON.parse(row.afterJson ?? row.beforeJson!).game_id > 0, `${row.tableName} carries game_id`);
    }
    assert.ok(!rows.some((row) => ["sync_runs", "sync_proposals", "sync_requests"].includes(row.tableName)), "service tables are not logged");
  });
});

describe("a repeat run on the same pages (requirement 10)", () => {
  test("changes no club table and writes no journal row; the caches are not reset", async () => {
    await runOnce(world);
    const before = await dumpData(world.main);
    world.harness.clock = START + 60 * 60 * 1000 + 1;
    world.harness.resets = 0;
    await runOnce(world);
    assert.deepEqual(await dumpData(world.main), before);
    assert.equal(world.harness.resets, 0);
    const runs = await runRows(world.main);
    assert.deepEqual(runs.slice(-3).map((row) => [row.status, row.addedCount, row.autoChangedCount, row.proposalsCount]),
      [["success", 0, 0, 0], ["success", 0, 0, 0], ["success", 0, 0, 0]]);
    assert.equal((await proposalRows(world.main)).length, 0);
  });
});

const HOUR = 60 * 60 * 1000;
const blackPage = (games: PageGame[], target: SyncWorld = world) => setTeamPage(target, BLACK_TEAM_URL, CLUBS.black, games, BLACK_ROSTER);
const orangePage = (games: PageGame[], target: SyncWorld = world) => setTeamPage(target, ORANGE_TEAM_URL, CLUBS.orange, games, ORANGE_ROSTER);
const gamesOn = async (date: string, target: SyncWorld = world) => (await gameRows(target.main)).filter((game) => game.date === date);
const linksOf = async (gameId: number, target: SyncWorld = world) =>
  (await target.main.select().from(schema.gameSources).where(eq(schema.gameSources.gameId, gameId))).map((link) => link.sourceId).sort();
const openProposals = async (target: SyncWorld = world) => (await proposalRows(target.main)).filter((row) => row.status === "open");

describe("the shared game of Black and Orange (correction 9)", () => {
  for (const orangeFirst of [false, true]) {
    test(`one game with two links whichever connection is read first (${orangeFirst ? "Orange" : "Black"} first)`, async () => {
      const target = await createSyncWorld({ orangeFirst });
      target.harness.clock = START;
      standardPages(target);
      await runOnce(target);
      const [derby] = await gamesOn("2026-06-06", target);
      assert.deepEqual(await linksOf(derby.id, target), [target.sync.sources.black, target.sync.sources.orange].sort((a, b) => a - b));
      const created = (await auditRows(target.main)).find((row) => row.tableName === "games" && row.recordKey === String(derby.id));
      assert.equal(created?.actorSourceId, Math.min(target.sync.sources.black, target.sync.sources.orange), "written by the connection with the smaller id");
      assert.equal((await gameRows(target.main)).filter((game) => [played.date, shared.date, orangeOnly.date].includes(game.date)).length, 3);
    });
  }

  test("Orange cannot be read: the new game is created once by Black; the next run adds Orange's link to the same game", async () => {
    world.pages[ORANGE_TEAM_URL] = { status: 503 };
    await runOnce(world);
    const [derby] = await gamesOn("2026-06-06");
    assert.deepEqual(await linksOf(derby.id), [world.sync.sources.black]);
    const orangeRow = (await runRows(world.main)).find((row) => row.sourceId === world.sync.sources.orange)!;
    assert.deepEqual([orangeRow.status, orangeRow.errorText], ["error", "lapa 1 nav nolasīta: HTTP 503"]);

    standardPages(world);
    world.harness.clock += HOUR;
    await runOnce(world);
    assert.equal((await gamesOn("2026-06-06")).length, 1, "not created a second time");
    assert.deepEqual(await linksOf(derby.id), [world.sync.sources.black, world.sync.sources.orange]);
  });

  test("a known shared game: Black reports another time while Orange is unreadable — nothing changes, nothing is proposed", async () => {
    await runOnce(world);
    const [derby] = await gamesOn("2026-06-06");
    blackPage([played, { ...shared, time: "12:30" }]);
    world.pages[ORANGE_TEAM_URL] = { status: 503 };
    world.harness.clock += HOUR;
    await runOnce(world);
    assert.equal((await gamesOn("2026-06-06"))[0].startTime, derby.startTime);
    assert.deepEqual(await openProposals(), []);
  });

  test("«Pārbaudīt tagad» of Black alone: a new shared game is created with Black's link, a change of a known one waits for Orange", async () => {
    await runOnce(world, { kind: "source", sourceId: world.sync.sources.black });
    const [derby] = await gamesOn("2026-06-06");
    assert.deepEqual(await linksOf(derby.id), [world.sync.sources.black]);
    assert.ok(!(await runRows(world.main)).some((row) => row.sourceId === world.sync.sources.orange), "Orange was not in this run");

    await runOnce(world);
    blackPage([played, { ...shared, time: "12:30" }]);
    world.harness.clock += HOUR;
    await runOnce(world, { kind: "source", sourceId: world.sync.sources.black });
    assert.equal((await gamesOn("2026-06-06"))[0].startTime, "11:00", "Orange did not consent");
    assert.equal((await gamesOn("2026-06-06")).length, 1);
  });

  test("a new shared game at two different venues is one question «which variant», and no game", async () => {
    await world.main.insert(schema.venues).values({ name: "Otrais laukums", createdAt: START });
    orangePage([{ ...shared, venue: "Otrais laukums" }, orangeOnly]);
    await runOnce(world);
    assert.deepEqual(await gamesOn("2026-06-06"), []);
    assert.deepEqual((await openProposals()).map((row) => [row.kind, row.subjectKey]), [["new_game_variant", "newgame:lff|9002"]]);
  });

  test("a known shared game with two different scores: one «sources disagree» per connection, the score stays empty", async () => {
    await runOnce(world);
    world.harness.clock = START + 6 * 24 * HOUR;
    blackPage([played, { ...shared, score: [2, 0] }]);
    orangePage([{ ...shared, score: [2, 1] }, orangeOnly]);
    await runOnce(world);
    const [derby] = await gamesOn("2026-06-06");
    assert.equal(derby.homeScore, null);
    const disagree = (await openProposals()).filter((row) => row.kind === "sources_disagree");
    assert.deepEqual(disagree.map((row) => [row.sourceId, row.subjectKey]).sort(), [
      [world.sync.sources.black, `game:${derby.id}|score`], [world.sync.sources.orange, `game:${derby.id}|score`],
    ].sort());
  });
});

describe("a game that disappeared", () => {
  test("is asked about only by a connection that read its whole list", async () => {
    await runOnce(world);
    const [first] = await gamesOn("2026-05-31");
    blackPage([shared]);
    world.harness.clock += HOUR;
    await runOnce(world);
    assert.deepEqual((await openProposals()).map((row) => [row.kind, row.sourceId, row.subjectKey]),
      [["game_missing", world.sync.sources.black, `game:${first.id}|missing`]]);
  });

  test("a second page of the list that fails makes Black unread: nothing is missing, nothing is written for Black", async () => {
    await runOnce(world);
    const page2 = lffListPageUrl(CLUBS.black, CID, 2);
    world.pages[BLACK_TEAM_URL] = lffTeamPage({ cid: CID, club: CLUBS.black, games: [shared], roster: BLACK_ROSTER, paging: { page: 1, pages: 2 } });
    world.pages[page2] = { status: 503 };
    world.harness.clock += HOUR;
    await runOnce(world);
    const blackRow = (await runRows(world.main)).filter((row) => row.sourceId === world.sync.sources.black).at(-1)!;
    assert.deepEqual([blackRow.status, blackRow.errorText], ["error", "lapa 2 nav nolasīta: HTTP 503"]);
    assert.deepEqual(await openProposals(), []);
  });

  test("a paged list read whole: the games of every page are there", async () => {
    world.pages[BLACK_TEAM_URL] = lffTeamPage({ cid: CID, club: CLUBS.black, games: [played], roster: BLACK_ROSTER, paging: { page: 1, pages: 2 } });
    world.pages[lffListPageUrl(CLUBS.black, CID, 2)] = lffTeamPage({ cid: CID, club: CLUBS.black, games: [shared], roster: BLACK_ROSTER, paging: { page: 2, pages: 2 } });
    await runOnce(world, { kind: "source", sourceId: world.sync.sources.black });
    assert.equal((await gamesOn("2026-05-31")).length, 1);
    assert.equal((await gamesOn("2026-06-06")).length, 1);
    const blackRow = (await runRows(world.main)).find((row) => row.sourceId === world.sync.sources.black)!;
    assert.equal(blackRow.status, "success");
  });
});

describe("two games against one opponent on one day without numbers", () => {
  test("10:00 and 16:00 are two games; a repeat run changes nothing", async () => {
    const morning: PageGame = { id: null, date: "2026-06-14", time: "10:00", home: CLUBS.black, away: CLUBS.opponent, protocol: null };
    const afternoon: PageGame = { ...morning, time: "16:00" };
    blackPage([played, morning, afternoon]);
    await runOnce(world);
    assert.deepEqual((await gamesOn("2026-06-14")).map((game) => game.startTime), ["10:00", "16:00"]);
    const before = await dumpData(world.main);
    world.harness.clock += HOUR;
    await runOnce(world);
    assert.deepEqual(await dumpData(world.main), before);
  });
});

describe("the protocol (requirement 12, the parts without answers)", () => {
  test("another author of one goal inside the window: the same number of events, one goal for each player", async () => {
    await runOnce(world);
    const [first] = await gamesOn("2026-05-31");
    const midfielder = { name: PEOPLE.midfielder.name, id: PEOPLE.midfielder.lffId };
    setProtocol(world, played, [twoGoalsWithoutMinutes[0], { ...twoGoalsWithoutMinutes[1], player: midfielder }, twoGoalsWithoutMinutes[2]], undefined, playedReport);
    world.harness.clock += HOUR;
    await runOnce(world);
    const events = await world.main.select().from(schema.gameEvents).where(eq(schema.gameEvents.gameId, first.id));
    assert.equal(events.length, 3);
    const goalsOf = (playerId: number) => events.filter((event) => event.kind === "goal" && event.playerId === playerId).length;
    assert.deepEqual([goalsOf(world.sync.players.striker), goalsOf(world.sync.players.midfielder)], [1, 1]);
    const replaced = (await auditRows(world.main)).filter((row) => row.tableName === "games" && row.recordKey === String(first.id) && row.afterJson?.includes("replaced"));
    assert.deepEqual(replaced.map((row) => row.actor), ["sync", "sync"], "replaced by the sync at creation and now");
  });
});

describe("a new game without a venue (correction 10)", () => {
  test("one question, no game and no invented venue; the repeat run keeps the one question", async () => {
    const venuesBefore = (await world.main.select().from(schema.venues)).length;
    const noVenue: PageGame = { id: "9010", date: "2026-06-20", time: "10:00", home: CLUBS.black, away: CLUBS.opponent, venue: null, protocol: null };
    blackPage([played, shared, noVenue]);
    await runOnce(world);
    world.harness.clock += HOUR;
    await runOnce(world);
    assert.deepEqual(await gamesOn("2026-06-20"), []);
    assert.equal((await world.main.select().from(schema.venues)).length, venuesBefore);
    assert.deepEqual((await proposalRows(world.main)).map((row) => [row.kind, row.subjectKey, row.status]), [["no_venue", "newgame:lff|9010", "open"]]);
  });
});

describe("the roster of an entry read from LFF (corrections 8 and 14)", () => {
  test("namesakes and a number that contradicts the name and date stay separate people; birth dates are stored as ISO", async () => {
    const [older] = await world.main.insert(schema.players).values({ name: "Paraugs Divdabis", birthdate: "2011-03-01", status: "active", isVisible: true, createdAt: START }).returning();
    setTeamPage(world, BLACK_TEAM_URL, CLUBS.black, [played, shared], [
      rosterRow(PEOPLE.midfielder),
      // LFF number of the striker, but the midfielder's name and birth date: a question, not a guess.
      { personId: PEOPLE.striker.lffId, name: PEOPLE.midfielder.name, birthDate: PEOPLE.midfielder.birthdate },
      { personId: "70010", name: "Paraugs Divdabis", birthDate: "2011-03-01" },
      { personId: "70011", name: "Paraugs Divdabis", birthDate: "2012-05-05" },
    ]);
    await runOnce(world, { kind: "source", sourceId: world.sync.sources.black });

    const rosterOfBlack = await world.main.select().from(schema.entryRosters).where(eq(schema.entryRosters.entryId, world.sync.entries.black));
    assert.deepEqual(rosterOfBlack.map((row) => row.playerId).sort((a, b) => a - b),
      [world.sync.players.striker, world.sync.players.midfielder, older.id].sort((a, b) => a - b), "the older namesake joined by name and exact date");
    const aliases = await world.main.select().from(schema.playerAliases).where(eq(schema.playerAliases.ownerId, older.id));
    assert.deepEqual(aliases.map((alias) => [alias.kind, alias.sourceType, alias.value]), [["external_id", "lff", "70010"]]);
    assert.equal((await world.main.select().from(schema.players)).filter((player) => player.name === "Paraugs Divdabis").length, 1, "no player is created by the sync");

    const questions = (await openProposals()).filter((row) => row.kind === "unknown_person" && row.subjectKey.startsWith("who:entry:"));
    assert.deepEqual(questions.map((row) => row.subjectKey).sort(), [
      `who:entry:${world.sync.entries.black}|${PEOPLE.striker.lffId}`, `who:entry:${world.sync.entries.black}|70011`,
    ].sort());
    const younger = JSON.parse(questions.find((row) => row.subjectKey.endsWith("|70011"))!.afterJson!);
    assert.equal(younger.content.birthDate, "2012-05-05", "read as 05.05.2012., stored as an ISO date");

    const journal = (await auditRows(world.main)).filter((row) => row.tableName === "entry_rosters" || row.tableName === "player_aliases");
    assert.deepEqual(journal.map((row) => [row.tableName, row.action, row.actor, row.actorSourceId]), [
      ["player_aliases", "create", "sync", world.sync.sources.black], ["entry_rosters", "create", "sync", world.sync.sources.black],
    ]);
  });
});

describe("questions about a game created by the same write", () => {
  test("get the new game's id in their key and the protocol version (the replacement's journal row) in their basis", async () => {
    setProtocol(world, played, [
      twoGoalsWithoutMinutes[0], { side: "home", kind: "goal", minute: 70, player: { name: "Nezināms Spēlētājs" } }, twoGoalsWithoutMinutes[2],
    ]);
    await runOnce(world);
    const [first] = await gamesOn("2026-05-31");
    const [question] = (await openProposals()).filter((row) => row.kind === "unknown_person");
    assert.match(question.subjectKey, new RegExp(`^who:game:${first.id}\\|event\\|main\\|home\\|[^|]+\\|0$`));
    assert.equal(question.gameId, first.id);
    const mark = (await auditRows(world.main)).find((row) => row.tableName === "games" && row.recordKey === String(first.id) && row.afterJson?.includes("replaced"))!;
    assert.equal(JSON.parse(question.beforeJson!).version, mark.id);
    assert.equal(world.harness.sent.length, 1, "a new question: one letter");

    // The same question next run: refreshed, not asked again; no new letter, no data changed.
    const before = await dumpData(world.main);
    world.harness.clock += HOUR;
    await runOnce(world);
    assert.deepEqual(await dumpData(world.main), before);
    assert.deepEqual((await openProposals()).filter((row) => row.kind === "unknown_person").map((row) => row.id), [question.id]);
    assert.equal(world.harness.sent.length, 1);
  });
});

describe("an opponent's logo from the LFF list", () => {
  test("is written by the sync as a photo with the external address; once the admin set the logo, a new one is only proposed", async () => {
    await runOnce(world);
    const logo = async () => (await world.main.select({ url: schema.photos.url }).from(schema.opponents)
      .leftJoin(schema.photos, eq(schema.photos.id, schema.opponents.logoPhotoId)).where(eq(schema.opponents.id, world.sync.opponents.main)))[0].url;
    const firstLogo = await logo();
    assert.match(firstLogo ?? "", /^https:\/\/lff\.lv\/files\//);
    const logged = (await auditRows(world.main)).filter((row) => row.tableName === "opponents");
    assert.deepEqual(logged.map((row) => [row.action, row.actor]), [["update", "sync"], ["update", "sync"]], "both opponents got their logo");

    const [own] = await world.main.insert(schema.photos).values({ url: "/uploads/logos/izdomajums.png", createdAt: START }).returning();
    await withWrite({ actor: "admin", userId: TEST_ADMIN_ID, afterCommit: () => {} }, (writer) => writer.update(schema.opponents, { id: world.sync.opponents.main }, { logoPhotoId: own.id }), world.other);
    world.harness.clock += HOUR;
    await runOnce(world);
    assert.equal(await logo(), "/uploads/logos/izdomajums.png", "the admin's logo stays");
    const proposal = (await openProposals()).find((row) => row.kind === "logo_manual")!;
    assert.deepEqual([JSON.parse(proposal.beforeJson!), JSON.parse(proposal.afterJson!)], ["/uploads/logos/izdomajums.png", firstLogo]);
  });
});

describe("links and names", () => {
  test("a link without a number gets the number once the source shows one", async () => {
    const later: PageGame = { id: null, date: "2026-06-20", time: "10:00", home: CLUBS.black, away: CLUBS.opponent, protocol: null };
    blackPage([played, shared, later]);
    await runOnce(world);
    const [game] = await gamesOn("2026-06-20");
    blackPage([played, shared, { ...later, id: "9020" }]);
    world.harness.clock += HOUR;
    await runOnce(world);
    const [link] = await world.main.select().from(schema.gameSources).where(eq(schema.gameSources.gameId, game.id));
    assert.equal(link.externalId, "9020");
    const logged = (await auditRows(world.main)).filter((row) => row.tableName === "game_sources" && row.action === "update");
    assert.deepEqual(logged.map((row) => [row.actor, row.actorSourceId, JSON.parse(row.afterJson!).external_id]), [["sync", world.sync.sources.black, "9020"]]);
    assert.equal((await gamesOn("2026-06-20")).length, 1);
  });

  test("gone from Black's whole list while Orange still shows it: the question says where it is alive", async () => {
    await runOnce(world);
    const [derby] = await gamesOn("2026-06-06");
    blackPage([played]);
    world.harness.clock += HOUR;
    await runOnce(world);
    const missing = (await openProposals()).filter((row) => row.kind === "game_missing");
    assert.deepEqual(missing.map((row) => [row.sourceId, row.subjectKey, JSON.parse(row.afterJson!)]),
      [[world.sync.sources.black, `game:${derby.id}|missing`, { aliveIn: [world.sync.sources.orange] }]]);
  });

  test("an unknown opponent is a question and its game waits; the question goes once the list no longer shows the name", async () => {
    const stranger: PageGame = { id: "9030", date: "2026-06-21", time: "10:00", home: CLUBS.black, away: { name: "Svešie", clubId: "2999" }, protocol: null };
    blackPage([played, shared, stranger]);
    await runOnce(world);
    assert.deepEqual(await gamesOn("2026-06-21"), []);
    assert.deepEqual((await openProposals()).map((row) => [row.kind, row.subjectKey]), [["unknown_opponent", "opponent:football|lff|Svešie"]]);
    blackPage([played, shared]);
    world.harness.clock += HOUR;
    await runOnce(world);
    assert.deepEqual(await openProposals(), []);
    assert.equal((await proposalRows(world.main))[0].status, "outdated");
  });
});

describe("which connections a run reads", () => {
  test("a disabled connection is not read and has no row; the shared game gets only Black's link", async () => {
    await world.main.update(schema.sources).set({ isEnabled: false }).where(eq(schema.sources.id, world.sync.sources.orange));
    await runOnce(world);
    const fetcher = world.harness.deps.fetcher as unknown as { requests: string[] };
    assert.ok(!fetcher.requests.includes(ORANGE_TEAM_URL));
    assert.ok(!(await runRows(world.main)).some((row) => row.sourceId === world.sync.sources.orange));
    const [derby] = await gamesOn("2026-06-06");
    assert.deepEqual(await linksOf(derby.id), [world.sync.sources.black]);
  });

  test("a Viola list read whole without any row of our team: the connection is partial and asks which team is ours", async () => {
    const tournament = "https://jelgavascempionats.jfcviola.lv/kalendars/?season=9";
    const [viola] = await world.main.insert(schema.sources).values({ entryId: world.sync.entries.black, type: "viola", isEnabled: true, isScheduled: true, createdAt: START }).returning();
    await world.main.insert(schema.sourceLinks).values({ sourceId: viola.id, name: "tournament", url: tournament, createdAt: START });
    world.pages[`https://jelgavascempionats.jfcviola.lv${violaCalendarPath("9")}`] = readSyncFixture("viola/calendar-full.json");
    await runOnce(world, { kind: "source", sourceId: viola.id });
    const [row] = (await runRows(world.main)).filter((run) => run.sourceId === viola.id);
    assert.deepEqual([row.status, row.errorText], ["partial", OUR_TEAM_MISSING_TEXT]);
    assert.ok((await openProposals()).some((proposal) => proposal.sourceId === viola.id && proposal.kind === "our_team_unknown"));
  });
});

describe("a Viola connection", () => {
  const TOURNAMENT = "https://jelgavascempionats.jfcviola.lv/kalendars/?season=9";
  // One finished game of our team (Viola team 7) against the opponent (team 8); its page is an invented sample.
  const calendar = JSON.stringify({
    total: "1", shown: 1,
    fields: ["idGame", "Date", "Time", "Ended", "idTeam1", "Team1", "idTeam2", "Team2", "Result1", "Result2", "Place", "League_idLeague", "League", "idSeasonTeam1", "TeamLogo1", "idSeasonTeam2", "TeamLogo2"],
    items: [["901", "22.11.2026", "11:00", "1", "7", "FK Paraugs", "8", "SK Izdomājums", "3", "1", "Parauga halle", "0", "", "61", "", "62", ""]],
  });

  test("a tournament list with two identical games without a number: asked, never merged by itself", async () => {
    const [viola] = await world.main.insert(schema.sources).values({ entryId: world.sync.entries.black, type: "viola", isEnabled: true, isScheduled: true, createdAt: START }).returning();
    await world.main.insert(schema.sourceLinks).values({ sourceId: viola.id, name: "tournament", url: TOURNAMENT, createdAt: START });
    await world.main.insert(schema.entryAliases).values({ ownerId: world.sync.entries.black, kind: "external_id", sourceType: "viola", value: "7", createdAt: START });
    await world.main.insert(schema.opponentAliases).values({ ownerId: world.sync.opponents.main, kind: "name", sourceType: null, value: "SK Izdomājums", createdAt: START });
    await world.main.insert(schema.venues).values({ name: "Parauga halle", createdAt: START });
    const data = JSON.parse(calendar) as { items: string[][] };
    const row = ["", ...data.items[0].slice(1)];
    world.pages[`https://jelgavascempionats.jfcviola.lv${violaCalendarPath("9")}`] = JSON.stringify({ ...data, total: "2", shown: 2, items: [row, row] });
    await runOnce(world, { kind: "source", sourceId: viola.id });
    assert.equal((await gamesOn("2026-11-22")).length, 0);
    const asked = (await openProposals()).filter((proposal) => proposal.sourceId === viola.id);
    assert.deepEqual(asked.map((proposal) => [proposal.kind, proposal.beforeJson]), [["same_time", '{"identical":true}']]);
  });

  test("our team in the list: the game is created with its protocol; a repeat run changes nothing", async () => {
    const [viola] = await world.main.insert(schema.sources).values({ entryId: world.sync.entries.black, type: "viola", isEnabled: true, isScheduled: true, createdAt: START }).returning();
    await world.main.insert(schema.sourceLinks).values({ sourceId: viola.id, name: "tournament", url: TOURNAMENT, createdAt: START });
    await world.main.insert(schema.entryAliases).values({ ownerId: world.sync.entries.black, kind: "external_id", sourceType: "viola", value: "7", createdAt: START });
    await world.main.insert(schema.opponentAliases).values({ ownerId: world.sync.opponents.main, kind: "name", sourceType: null, value: "SK Izdomājums", createdAt: START });
    // Viola has no roster: its players are known by their number there.
    await world.main.insert(schema.playerAliases).values([
      { ownerId: world.sync.players.striker, kind: "external_id", sourceType: "viola", value: "101", createdAt: START },
      { ownerId: world.sync.players.midfielder, kind: "external_id", sourceType: "viola", value: "102", createdAt: START },
    ]);
    const [hall] = await world.main.insert(schema.venues).values({ name: "Parauga halle", createdAt: START }).returning();
    world.pages[`https://jelgavascempionats.jfcviola.lv${violaCalendarPath("9")}`] = calendar;
    world.pages["https://jelgavascempionats.jfcviola.lv/kalendars/901/"] = readSyncFixture("viola/game-played.html");

    await runOnce(world, { kind: "source", sourceId: viola.id });
    const [game] = await gamesOn("2026-11-22");
    assert.deepEqual([game.homeEntryId, game.awayOpponentId, game.venueId, game.homeScore, game.awayScore],
      [world.sync.entries.black, world.sync.opponents.main, hall.id, 3, 1]);
    assert.deepEqual(await linksOf(game.id), [viola.id]);
    const events = await world.main.select().from(schema.gameEvents).where(eq(schema.gameEvents.gameId, game.id));
    assert.ok(events.some((event) => event.kind === "goal" && event.playerId === world.sync.players.striker), "the protocol was read");
    const [row] = (await runRows(world.main)).filter((run) => run.sourceId === viola.id);
    assert.equal(row.status, "success");

    const before = await dumpData(world.main);
    world.harness.clock += HOUR;
    await runOnce(world, { kind: "source", sourceId: viola.id });
    assert.deepEqual(await dumpData(world.main), before);
  });
});

describe("the connection row", () => {
  test("an identical row repeated in the list is ignored", async () => {
    blackPage([played, shared, played]);
    await runOnce(world);
    const blackRow = (await runRows(world.main)).find((row) => row.sourceId === world.sync.sources.black)!;
    assert.deepEqual([blackRow.status, blackRow.errorText], ["success", null]);
    assert.equal((await gamesOn("2026-05-31")).length, 1);
  });

  test("one game number with different data: read, but the row is partial with the note", async () => {
    blackPage([played, shared, { ...played, time: "18:00" }]);
    await runOnce(world);
    const blackRow = (await runRows(world.main)).find((row) => row.sourceId === world.sync.sources.black)!;
    assert.deepEqual([blackRow.status, blackRow.errorText], ["partial", "atkārtots numurs 9001"]);
    assert.equal((await gamesOn("2026-05-31")).length, 1);
  });
});
