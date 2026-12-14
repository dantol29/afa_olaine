// Acceptance, criterion 11.1: the namesake cases that need a real sync run. The runs read invented pages and write
// into the site's own database, so the admin's answers and the public profile are checked on the same data. The cases
// share that database; each uses its own entry, game or names and runs only its own connection. Every name is invented.
import assert from "node:assert/strict";
import { before, describe, test } from "node:test";

import { and, eq } from "drizzle-orm";

import { previewEntryRoster, saveEntryRoster } from "@/app/admin/(protected)/cempionati/entry-roster-writes";
import { createEntry } from "@/app/admin/(protected)/cempionati/entry-writes";
import * as schema from "@/db/schema";
import { loadPlayerProfile } from "@/lib/public-profile-data";
import { createMapFetcher, type MapPage } from "@/lib/sync/fetch";
import { violaCalendarPath } from "@/lib/sync/parsers/viola/calendar";
import { runSync } from "@/lib/sync/pipeline";
import { applyProposal, type Choice } from "@/lib/sync/proposals/answer";
import { proposalVersion } from "@/lib/sync/proposals/version";
import { createHarness, type Harness, START } from "@/lib/sync/run/run-test-support";
import { startSyncRun } from "@/lib/sync/run/start";

import { type Dataset, insertDataset } from "./dataset";
import { applySchema, db, TEST_ADMIN_ID, insertTestAdmin } from "./db";
import { formData } from "./form";
import { lffTeamUrl } from "./sync-builders";
import { BLACK_TEAM_URL, CID, CLUBS, insertSyncData, ORANGE_TEAM_URL, PEOPLE, type SyncData } from "./sync-database";
import { readSyncFixture } from "./sync-fixtures";
import { lffProtocolPage, lffTeamPage, type PageClub, type PageEvent, type PageGame, type PageReport, type PageRosterRow } from "./sync-pages";

const HOUR = 60 * 60 * 1000;

let data: Dataset;
let sync: SyncData;
let harness: Harness;
const pages: Record<string, MapPage> = {};

before(async () => {
  await applySchema();
  await insertTestAdmin();
  data = await insertDataset(db);
  sync = await insertSyncData(db, data);
  harness = createHarness(db);
  harness.clock = START;
  harness.deps.fetcher = createMapFetcher(pages);
});

async function run(sourceId: number) {
  harness.clock += HOUR;
  let later: (() => Promise<void>) | undefined;
  const answer = await startSyncRun({ kind: "source", sourceId }, null, harness.deps, runSync, (callback) => {
    later = callback;
  });
  assert.ok("runId" in answer, JSON.stringify(answer));
  await later!();
}

/** The club's team page and, for every game, its protocol page. */
function setPages(url: string, club: PageClub, roster: PageRosterRow[], games: [PageGame, PageEvent[], PageReport?][] = []) {
  pages[url] = lffTeamPage({ cid: CID, club, games: games.map(([game]) => game), roster });
  for (const [game, events, report] of games) {
    pages[`https://lff.lv${game.protocol}`] = lffProtocolPage({
      cid: CID, date: game.date, time: game.time!, home: game.home, away: game.away, score: game.score ?? null, events, report,
    });
  }
}

const openQuestions = async (sourceId: number) => (await db.select().from(schema.syncProposals))
  .filter((row) => row.sourceId === sourceId && row.status === "open" && row.kind === "unknown_person");

async function answer(proposalId: number, choice: Choice) {
  const [row] = await db.select().from(schema.syncProposals).where(eq(schema.syncProposals.id, proposalId));
  assert.deepEqual(await applyProposal({ proposalId, version: proposalVersion(row), choice }, { userId: TEST_ADMIN_ID, db, afterCommit: () => {}, now: () => harness.clock }), { ok: true });
}

const newPlayer = (name: string, birthdate: string): Choice => ({ kind: "newPlayer", name, birthdate, status: "external", approximateDate: false });
const eventsOf = async (date: string) => {
  const [game] = await db.select().from(schema.games).where(eq(schema.games.date, date));
  return {
    game,
    events: (await db.select().from(schema.gameEvents).where(eq(schema.gameEvents.gameId, game.id))).sort((a, b) => (a.sequence ?? 0) - (b.sequence ?? 0)),
    lineups: await db.select().from(schema.gameLineups).where(eq(schema.gameLineups.gameId, game.id)),
  };
};
const rosterOf = async (entryId: number) =>
  (await db.select().from(schema.entryRosters).where(eq(schema.entryRosters.entryId, entryId))).map((row) => row.playerId);

describe("criterion 11.1: two new namesakes on one LFF team page", () => {
  for (const [label, name, dates] of [
    ["different birth dates", "Oskars Dvīņubrālis", ["2012-01-01", "2012-02-02"]],
    ["the same birth date", "Hugo Dvīņubrālis", ["2012-03-03", "2012-03-03"]],
  ] as const) {
    test(`are two questions and two people (${label})`, async () => {
      const numbers = dates.map((_, index) => `${name === "Hugo Dvīņubrālis" ? 7120 : 7110}${index}`);
      // A page without any game counts as a failed read, so it lists one ahead.
      const ahead: PageGame = { id: "9310", date: "2026-06-20", time: "10:00", home: CLUBS.orange, away: CLUBS.opponent, protocol: null };
      pages[ORANGE_TEAM_URL] = lffTeamPage({ cid: CID, club: CLUBS.orange, games: [ahead], roster: dates.map((birthDate, index) => ({ personId: numbers[index], name, birthDate })) });
      await run(sync.sources.orange);
      const questions = (await openQuestions(sync.sources.orange)).filter((row) => numbers.some((number) => row.subjectKey.endsWith(`|${number}`)));
      assert.equal(questions.length, 2);
      for (const question of questions) await answer(question.id, newPlayer(name, dates[numbers.findIndex((number) => question.subjectKey.endsWith(`|${number}`))]));
      await run(sync.sources.orange);

      const people = await db.select().from(schema.players).where(eq(schema.players.name, name));
      assert.equal(people.length, 2);
      const roster = await rosterOf(sync.entries.orange);
      assert.ok(people.every((person) => roster.includes(person.id)));
      assert.deepEqual((await openQuestions(sync.sources.orange)).filter((row) => numbers.some((number) => row.subjectKey.endsWith(`|${number}`))), []);
    });
  }
});

describe("criterion 11.1: one protocol line of an entry whose roster was typed by hand", () => {
  /** A new entry of the championship whose roster the admin types in: the one player on file with this name. */
  async function typedEntry(entryName: string, player: { id: number; name: string; birthdate: string }) {
    const created = await createEntry(sync.championship, formData({ name: entryName }), { userId: TEST_ADMIN_ID, afterCommit: () => {} });
    assert.ok("ok" in created, JSON.stringify(created));
    const input = { kind: "manual", rows: [{ name: player.name, birthdate: player.birthdate.split("-").reverse().join("."), number: null, position: null }] };
    const plan = await previewEntryRoster(created.ok.id, input);
    assert.ok("ok" in plan, JSON.stringify(plan));
    const versions = Object.fromEntries(plan.ok.rows.map((row) => [row.key, row.version]));
    const saved = await saveEntryRoster(created.ok.id, { input, answers: {}, versions }, { userId: TEST_ADMIN_ID, afterCommit: () => {} });
    assert.ok("ok" in saved, JSON.stringify(saved));
    assert.deepEqual(await rosterOf(created.ok.id), [player.id]);
    return created.ok.id;
  }

  test("a connection that gives no roster (Viola): a question, not the only player of that name", async () => {
    // The sample game page names the scorer «Jānis Paraugs»; the entry's only player of that name has no Viola number.
    const [known] = await db.select().from(schema.players).where(eq(schema.players.id, sync.players.striker));
    assert.equal(known.name, "Jānis Paraugs");
    const entryId = await typedEntry("AFA Parauga Halle", known);

    const [viola] = await db.insert(schema.sources).values({ entryId, type: "viola", isEnabled: true, isScheduled: true, createdAt: START }).returning();
    await db.insert(schema.sourceLinks).values({ sourceId: viola.id, name: "tournament", url: "https://jelgavascempionats.jfcviola.lv/kalendars/?season=9", createdAt: START });
    await db.insert(schema.entryAliases).values({ ownerId: entryId, kind: "external_id", sourceType: "viola", value: "7", createdAt: START });
    await db.insert(schema.opponentAliases).values({ ownerId: sync.opponents.main, kind: "name", sourceType: null, value: "SK Izdomājums", createdAt: START });
    await db.insert(schema.venues).values({ name: "Parauga halle", createdAt: START });
    pages[`https://jelgavascempionats.jfcviola.lv${violaCalendarPath("9")}`] = JSON.stringify({
      total: "1", shown: 1,
      fields: ["idGame", "Date", "Time", "Ended", "idTeam1", "Team1", "idTeam2", "Team2", "Result1", "Result2", "Place", "League_idLeague", "League", "idSeasonTeam1", "TeamLogo1", "idSeasonTeam2", "TeamLogo2"],
      items: [["901", "22.11.2026", "11:00", "1", "7", "FK Paraugs", "8", "SK Izdomājums", "3", "1", "Parauga halle", "0", "", "61", "", "62", ""]],
    });
    pages["https://jelgavascempionats.jfcviola.lv/kalendars/901/"] = readSyncFixture("viola/game-played.html");
    await run(viola.id);

    const { events } = await eventsOf("2026-11-22");
    assert.ok(events.length > 0, "the protocol was read");
    assert.ok(events.every((event) => event.playerId !== known.id && event.secondPlayerId !== known.id), "nothing was given to him by name");
    assert.ok((await openQuestions(viola.id)).some((row) => JSON.parse(row.afterJson!).candidates.some((candidate: { id: number }) => candidate.id === known.id)));
  });

  // The hand-typed player is not on the team page in either case, so nothing from the source says he is in the entry.
  for (const [label, clubId, name, listed] of [
    ["lists nobody", "1009", "Niks Vienīgais", []],
    ["lists only someone else", "1010", "Kims Vienīgais", [{ personId: "70555", name: "Cits Cilvēks", birthDate: "2011-08-08" }]],
  ] as const) {
    test(`an LFF connection whose team page ${label}: still a question, the roster came from the admin`, async () => {
      const club: PageClub = { name: `AFA Parauga ${clubId}`, clubId };
      const [owner] = await db.insert(schema.players).values({ name, birthdate: "2011-05-05", status: "active", isVisible: true, createdAt: START }).returning();
      const entryId = await typedEntry(club.name, owner);
      const url = lffTeamUrl(clubId, CID);
      const [source] = await db.insert(schema.sources).values({ entryId, type: "lff", isEnabled: true, isScheduled: true, createdAt: START }).returning();
      await db.insert(schema.sourceLinks).values({ sourceId: source.id, name: "team", url, createdAt: START });
      const game: PageGame = {
        id: `93${clubId}`, date: clubId === "1009" ? "2026-05-28" : "2026-05-27", time: "14:00", home: club, away: CLUBS.opponent,
        score: [1, 0], protocol: `/speles/game-93${clubId}/`,
      };
      setPages(url, club, [...listed], [[game, [{ side: "home", kind: "goal", minute: 5, player: { name } }]]]);
      await run(source.id);

      const [row] = (await db.select().from(schema.syncRuns)).filter((candidate) => candidate.sourceId === source.id);
      assert.equal(row.status, "success", "the page was read whole");
      const { events } = await eventsOf(game.date);
      assert.deepEqual(events.map((event) => event.playerId), [null], "the goal is not given to the only player of that name");
      assert.equal((await openQuestions(source.id)).filter((question) => question.subjectKey.includes("|event|")).length, 1);
    });
  }

  // The same typed-in player, once listed on the page and once not: the first binds by the name, the second asks; a
  // repeat run changes neither the goal nor the questions.
  for (const [label, clubId, name, onPage, expected] of [
    ["lists him", "1011", "Lauris Divreiz", true, "bound"],
    ["does not list him", "1012", "Mairis Divreiz", false, "asked"],
  ] as const) {
    test(`an LFF team page that ${label}: the goal is ${expected}, and a second run changes nothing`, async () => {
      const club: PageClub = { name: `AFA Parauga ${clubId}`, clubId };
      const [owner] = await db.insert(schema.players).values({ name, birthdate: "2011-06-06", status: "active", isVisible: true, createdAt: START }).returning();
      const entryId = await typedEntry(club.name, owner);
      const url = lffTeamUrl(clubId, CID);
      const [source] = await db.insert(schema.sources).values({ entryId, type: "lff", isEnabled: true, isScheduled: true, createdAt: START }).returning();
      await db.insert(schema.sourceLinks).values({ sourceId: source.id, name: "team", url, createdAt: START });
      const game: PageGame = {
        id: `93${clubId}`, date: clubId === "1011" ? "2026-05-26" : "2026-05-25", time: "14:00", home: club, away: CLUBS.opponent,
        score: [1, 0], protocol: `/speles/game-93${clubId}/`,
      };
      const listed = [{ personId: `70${clubId}`, name: onPage ? name : "Cits Cilvēks", birthDate: onPage ? "2011-06-06" : "2011-08-08" }];
      setPages(url, club, listed, [[game, [{ side: "home", kind: "goal", minute: 5, player: { name } }]]]);
      await run(source.id);
      const first = await eventsOf(game.date);
      assert.deepEqual(first.events.map((event) => event.playerId), [onPage ? owner.id : null]);
      const proposals = async () => (await db.select().from(schema.syncProposals)).filter((row) => row.sourceId === source.id)
        .map((row) => `${row.kind}|${row.subjectKey}|${row.status}`).sort();
      const before = await proposals();
      assert.equal(before.filter((row) => row.includes("|event|") && row.endsWith("|open")).length, onPage ? 0 : 1);

      await run(source.id);
      const second = await eventsOf(game.date);
      assert.deepEqual(second.events, first.events);
      assert.deepEqual(await proposals(), before);
    });
  }
});

describe("criterion 11.1: a second namesake arrives on the team page in the same run", () => {
  test("the protocol lines without a date are asked; answered, there are two people", async () => {
    const name = PEOPLE.striker.name;
    const first = sync.players.striker;
    const game: PageGame = { id: "9301", date: "2026-05-31", time: "10:00", home: CLUBS.black, away: CLUBS.opponent, score: [1, 0], protocol: "/speles/game-9301/" };
    setPages(BLACK_TEAM_URL, CLUBS.black,
      [{ personId: PEOPLE.striker.lffId, name, birthDate: PEOPLE.striker.birthdate }, { personId: "70099", name, birthDate: "2012-12-12" }],
      [[game, [{ side: "home", kind: "goal", minute: 7, player: { name } }], { home: [{ number: 9, name }], away: [] }]]);
    await run(sync.sources.black);

    const before = await eventsOf(game.date);
    assert.deepEqual([before.events.map((event) => event.playerId), before.lineups], [[null], []]);
    const questions = await openQuestions(sync.sources.black);
    const rosterQuestion = questions.find((row) => row.subjectKey.startsWith("who:entry:") && row.subjectKey.endsWith("|70099"))!;
    const goalQuestion = questions.find((row) => row.subjectKey.includes("|event|"))!;
    const lineupQuestion = questions.find((row) => row.subjectKey.includes("|lineup|"))!;
    assert.ok(rosterQuestion && goalQuestion && lineupQuestion);
    for (const question of [goalQuestion, lineupQuestion]) {
      const shown = JSON.parse(question.afterJson!);
      assert.deepEqual(shown.candidates.map((candidate: { id: number }) => candidate.id), [first]);
      assert.deepEqual(shown.pending.map((row: { birthDate: string }) => row.birthDate), ["2012-12-12"], "the new one is offered too");
    }

    await answer(rosterQuestion.id, newPlayer(name, "2012-12-12"));
    const [second] = (await db.select().from(schema.players).where(and(eq(schema.players.name, name), eq(schema.players.birthdate, "2012-12-12"))));
    await answer(goalQuestion.id, { kind: "player", playerId: second.id });
    await answer(lineupQuestion.id, { kind: "player", playerId: second.id });
    await run(sync.sources.black);
    const after = await eventsOf(game.date);
    assert.deepEqual([after.events.map((event) => event.playerId), after.lineups.map((row) => row.playerId)], [[second.id], [second.id]]);
    const roster = await rosterOf(sync.entries.black);
    assert.ok(roster.includes(first) && roster.includes(second.id));
  });
});

describe("criterion 11.1: two goals without a minute, written alike, scored by two namesakes", () => {
  test("each goal goes to the person of its own answer, also in the public profiles", async () => {
    const name = "Edgars Dubultnieks";
    const people = [];
    for (const birthdate of ["2011-01-11", "2011-02-22"]) {
      const [person] = await db.insert(schema.players).values({ name, birthdate, status: "active", isVisible: true, createdAt: START }).returning();
      await db.insert(schema.entryRosters).values({ entryId: sync.entries.black, playerId: person.id, createdAt: START });
      people.push(person);
    }
    const game: PageGame = { id: "9302", date: "2026-05-29", time: "10:00", home: CLUBS.black, away: CLUBS.otherOpponent, score: [2, 0], protocol: "/speles/game-9302/" };
    const goal: PageEvent = { side: "home", kind: "goal", minute: null, player: { name } };
    setPages(BLACK_TEAM_URL, CLUBS.black, people.map((person, index) => ({ personId: `7200${index}`, name, birthDate: person.birthdate })), [[game, [goal, goal]]]);
    await run(sync.sources.black);

    const { game: stored } = await eventsOf(game.date);
    const questions = (await openQuestions(sync.sources.black)).filter((row) => row.gameId === stored.id)
      .sort((a, b) => a.subjectKey.localeCompare(b.subjectKey));
    assert.equal(questions.length, 2);
    // The second question first: the answers must not depend on the order they are given in.
    await answer(questions[1].id, { kind: "player", playerId: people[1].id });
    assert.deepEqual([(await loadPlayerProfile(people[0].id))?.goals, (await loadPlayerProfile(people[1].id))?.goals], [0, 1]);
    await answer(questions[0].id, { kind: "player", playerId: people[0].id });
    await run(sync.sources.black);
    assert.deepEqual((await eventsOf(game.date)).events.map((event) => event.playerId), [people[0].id, people[1].id]);
    assert.deepEqual([(await loadPlayerProfile(people[0].id))?.goals, (await loadPlayerProfile(people[1].id))?.goals], [1, 1]);
  });
});
