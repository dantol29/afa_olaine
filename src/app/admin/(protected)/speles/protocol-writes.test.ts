import assert from "node:assert/strict";
import { before, describe, test } from "node:test";

import { asc, eq } from "drizzle-orm";

import * as schema from "@/db/schema";
import { compareProtocolOrder } from "@/lib/admin-protocol-order";

import { journalMark, journalSince, journalSummary } from "../../../../../test/admin-content";
import { applySchema, db } from "../../../../../test/db";
import { type Dataset, insertDataset } from "../../../../../test/dataset";
import { formData } from "../../../../../test/form";
import { deleteGameEvent, moveGameEvent, removeGameStaffRow, removeLineupRow, removeReferee, saveGameEvent, saveGameStaffRow, saveLineupRow, saveReferee, updateGameStaffRole, updateLineupRow, updateRefereeRole } from "../../../../../test/admin-rows";

// The protocol written by hand on made-up data: who may be an event's author, our people on our side only, a lineup
// row per player, the order of the lines, and that every row is the admin's own journal row (never a "replaced" mark).

let data: Dataset;
const afterCommit = () => {};

before(async () => {
  await applySchema();
  data = await insertDataset(db);
});

/** The dataset's first game: AFA Olaine (home) against an opponent; AFA Olaine's roster has two players. */
const homeWin = () => data.games.homeWin;
/** The derby: our two entries against each other. */
const derby = () => data.games.derby;

async function eventsOf(gameId: number) {
  return (await db.select().from(schema.gameEvents).where(eq(schema.gameEvents.gameId, gameId))).sort(compareProtocolOrder);
}

describe("an event's author", () => {
  test("is a player of the game's lineup or of the entry roster; an unknown player is refused with the way to add him", async () => {
    // The goalkeeper is in the lineup and the roster; the younger namesake is only in the other entry's roster, which is not this game's.
    const ok = await saveGameEvent(homeWin(), null, formData({ kind: "yellow", side: "home", playerId: String(data.players.goalkeeper), minute: "20" }), afterCommit);
    assert.ok("ok" in ok, JSON.stringify(ok));
    const outside = await saveGameEvent(homeWin(), null, formData({ kind: "goal", side: "home", playerId: String(data.players.namesakeYounger), minute: "21" }), afterCommit);
    assert.ok("error" in outside && /Vispirms pievienojiet viņu spēles sastāvam/.test(outside.error));
    const missing = await saveGameEvent(homeWin(), null, formData({ kind: "goal", side: "home", playerId: "99999" }), afterCommit);
    assert.ok("error" in missing && /nav atrasts/.test(missing.error));
  });

  test("an event keeps its player when he has left the lineup and the rosters; a new link to such a player is still refused", async () => {
    const [game] = await db.insert(schema.games).values({ homeEntryId: data.entries.first, awayOpponentId: data.opponents.paraugciems, venueId: data.venues.stadium, date: "2026-08-01", startTime: "10:00", createdAt: Date.now() }).returning();
    const lineup = await saveLineupRow(game.id, formData({ side: "home", playerId: String(data.players.goalkeeper) }), afterCommit);
    assert.ok("ok" in lineup);
    const saved = await saveGameEvent(game.id, null, formData({ kind: "yellow", side: "home", playerId: String(data.players.goalkeeper), minute: "20" }), afterCommit);
    assert.ok("ok" in saved);
    // He leaves the entry roster and the lineup, then the minute is corrected.
    await db.delete(schema.entryRosters).where(eq(schema.entryRosters.playerId, data.players.goalkeeper));
    assert.ok("ok" in await removeLineupRow(lineup.ok.id, afterCommit));
    const edited = await saveGameEvent(game.id, saved.ok.id, formData({ kind: "yellow", side: "home", playerId: String(data.players.goalkeeper), minute: "25" }), afterCommit);
    assert.ok("ok" in edited, JSON.stringify(edited));
    const [row] = await db.select().from(schema.gameEvents).where(eq(schema.gameEvents.id, saved.ok.id));
    assert.deepEqual([row.playerId, row.minute], [data.players.goalkeeper, 25]);
    // The kept player's side is still checked: the opponent's side takes no player of ours; an own goal moves him to the other side.
    const toOpponent = await saveGameEvent(game.id, saved.ok.id, formData({ kind: "yellow", side: "away", playerId: String(data.players.goalkeeper), minute: "25" }), afterCommit);
    assert.ok("error" in toOpponent && /pretinieka puse/.test(toOpponent.error));
    const ownGoal = await saveGameEvent(game.id, saved.ok.id, formData({ kind: "own_goal", side: "home", playerId: String(data.players.goalkeeper), minute: "25" }), afterCommit);
    assert.ok("error" in ownGoal && /pretinieka puse/.test(ownGoal.error));
    const fresh = await saveGameEvent(game.id, null, formData({ kind: "red", side: "home", playerId: String(data.players.goalkeeper), minute: "30" }), afterCommit);
    assert.ok("error" in fresh && /Vispirms pievienojiet viņu spēles sastāvam/.test(fresh.error));
  });

  test("on the opponent's side is text only; text and a player together are refused; an unknown person of ours may be text", async () => {
    const list = await saveGameEvent(homeWin(), null, formData({ kind: "goal", side: "away", playerId: String(data.players.goalkeeper) }), afterCommit);
    assert.ok("error" in list && /pretinieka puse/.test(list.error));
    const typed = await saveGameEvent(homeWin(), null, formData({ kind: "goal", side: "away", playerName: "Rival Nr. 7", minute: "55" }), afterCommit);
    assert.ok("ok" in typed, JSON.stringify(typed));
    const both = await saveGameEvent(homeWin(), null, formData({ kind: "goal", side: "home", playerId: String(data.players.goalkeeper), playerName: "Kāds" }), afterCommit);
    assert.ok("error" in both && /ne abus/.test(both.error));
    const ours = await saveGameEvent(homeWin(), null, formData({ kind: "red", side: "home", playerName: "Nezināms Mūsējais", minute: "70" }), afterCommit);
    assert.ok("ok" in ours, JSON.stringify(ours));
    const nobody = await saveGameEvent(homeWin(), null, formData({ kind: "goal", side: "home" }), afterCommit);
    assert.ok("ok" in nobody, "a source may name nobody");
  });

  test("an own goal counts for one side and is scored by a player of the other", async () => {
    // Home's own goal, in favour of away (an opponent): scored by our player, so the player is of the other side.
    const forOpponent = await saveGameEvent(homeWin(), null, formData({ kind: "own_goal", side: "away", playerId: String(data.players.goalkeeper), minute: "5" }), afterCommit);
    assert.ok("ok" in forOpponent, JSON.stringify(forOpponent));
    const wrong = await saveGameEvent(homeWin(), null, formData({ kind: "own_goal", side: "home", playerId: String(data.players.goalkeeper), minute: "6" }), afterCommit);
    assert.ok("error" in wrong && /pretinieka puse/.test(wrong.error));
    const second = await saveGameEvent(homeWin(), null, formData({ kind: "own_goal", side: "away", secondPlayerName: "Kāds", minute: "7" }), afterCommit);
    assert.ok("error" in second && /Pašgolam/.test(second.error));
  });

  test("minute, added minutes and seconds are kept as given; added minutes need a minute", async () => {
    const saved = await saveGameEvent(homeWin(), null, formData({ kind: "goal", side: "home", playerId: String(data.players.goalkeeper), minute: "90", addedMinutes: "3", second: "15" }), afterCommit);
    assert.ok("ok" in saved);
    const [row] = await db.select().from(schema.gameEvents).where(eq(schema.gameEvents.id, saved.ok.id));
    assert.deepEqual([row.minute, row.addedMinutes, row.second], [90, 3, 15]);
    const lonely = await saveGameEvent(homeWin(), null, formData({ kind: "goal", side: "home", addedMinutes: "3" }), afterCommit);
    assert.ok("error" in lonely);
  });
});

describe("the order of the lines", () => {
  test("a new event goes last; up and down swap neighbours and number the lines afresh", async () => {
    const id = derby();
    const added: number[] = [];
    for (const minute of ["10", "20", "30"]) {
      const result = await saveGameEvent(id, null, formData({ kind: "yellow", side: "home", playerName: `Spēlētājs ${minute}`, minute }), afterCommit);
      assert.ok("ok" in result);
      added.push(result.ok.id);
    }
    assert.deepEqual((await eventsOf(id)).map((event) => event.sequence), [0, 1, 2]);
    const mark = await journalMark();
    assert.ok("ok" in await moveGameEvent(added[2], "up", afterCommit));
    assert.deepEqual((await eventsOf(id)).map((event) => event.id), [added[0], added[2], added[1]]);
    assert.deepEqual(journalSummary(await journalSince(mark)), ["game_events update", "game_events update"]);
    // At the top, "up" changes nothing and writes nothing.
    const top = await journalMark();
    await moveGameEvent(added[0], "up", afterCommit);
    assert.deepEqual(await journalSince(top), []);
  });

  test("events without a number (from a source) sort after numbered ones and get numbers when moved", async () => {
    const [game] = await db.insert(schema.games).values({ homeEntryId: data.entries.first, awayOpponentId: data.opponents.paraugciems, venueId: data.venues.stadium, date: "2026-07-01", startTime: "10:00", createdAt: Date.now() }).returning();
    const rows = await db.insert(schema.gameEvents).values([
      { gameId: game.id, kind: "goal", side: "home", playerName: "A", createdAt: Date.now() },
      { gameId: game.id, kind: "goal", side: "home", playerName: "B", createdAt: Date.now() },
    ]).returning();
    await moveGameEvent(rows[1].id, "up", afterCommit);
    const ordered = await eventsOf(game.id);
    assert.deepEqual(ordered.map((event) => [event.playerName, event.sequence]), [["B", 0], ["A", 1]]);
  });

  test("an event is edited and deleted as one journal row each, by the admin", async () => {
    const saved = await saveGameEvent(derby(), null, formData({ kind: "goal", side: "home", playerName: "Autors", minute: "44" }), afterCommit);
    assert.ok("ok" in saved);
    const mark = await journalMark();
    assert.ok("ok" in await saveGameEvent(derby(), saved.ok.id, formData({ kind: "penalty_goal", side: "home", playerName: "Autors", minute: "45" }), afterCommit));
    assert.ok("ok" in await deleteGameEvent(saved.ok.id, afterCommit));
    const journal = await journalSince(mark);
    assert.deepEqual(journalSummary(journal), ["game_events update", "game_events delete"]);
    assert.ok(journal.every((row) => row.actor === "admin"));
    assert.ok(!journal.some((row) => row.table === "games"), "no \"protocol replaced\" mark: the sync sees a manual edit");
  });
});

describe("the game's lineup", () => {
  test("a player of the club, one only once; the entry roster is not changed; the shirt number is the game's own", async () => {
    const id = derby();
    const rosterBefore = await db.$count(schema.entryRosters);
    const added = await saveLineupRow(id, formData({ side: "home", playerId: String(data.players.namesakeOlder), number: "19", isStarter: "1", isCaptain: "on" }), afterCommit);
    assert.ok("ok" in added, JSON.stringify(added));
    const [row] = await db.select().from(schema.gameLineups).where(eq(schema.gameLineups.id, added.ok.id));
    assert.deepEqual([row.number, row.isStarter, row.isCaptain, row.isGoalkeeper], [19, true, true, false]);
    const twice = await saveLineupRow(id, formData({ side: "away", playerId: String(data.players.namesakeOlder) }), afterCommit);
    assert.ok("error" in twice && /jau ir spēles sastāvā/.test(twice.error));
    assert.equal(await db.$count(schema.entryRosters), rosterBefore);
    const [player] = await db.select().from(schema.players).where(eq(schema.players.id, data.players.namesakeOlder));
    assert.equal(player.number, 9, "the player's own number is untouched");
  });

  test("starter, substitute and not-told are three values; the marks are edited and the row removed", async () => {
    const id = derby();
    const added = await saveLineupRow(id, formData({ side: "away", playerId: String(data.players.namesakeYounger), isStarter: "" }), afterCommit);
    assert.ok("ok" in added);
    const [unknown] = await db.select().from(schema.gameLineups).where(eq(schema.gameLineups.id, added.ok.id));
    assert.equal(unknown.isStarter, null);
    assert.ok("ok" in await updateLineupRow(added.ok.id, formData({ number: "4", isStarter: "0", isGoalkeeper: "on" }), afterCommit));
    const [edited] = await db.select().from(schema.gameLineups).where(eq(schema.gameLineups.id, added.ok.id));
    assert.deepEqual([edited.number, edited.isStarter, edited.isGoalkeeper], [4, false, true]);
    assert.ok("error" in await updateLineupRow(added.ok.id, formData({ isStarter: "maybe" }), afterCommit));
    assert.ok("ok" in await removeLineupRow(added.ok.id, afterCommit));
    assert.equal(await db.$count(schema.gameLineups, eq(schema.gameLineups.id, added.ok.id)), 0);
  });

  test("a new player is typed in (name, birthdate as DD.MM.GGGG.) and made hidden, not from the club, birthdate stored as ISO", async () => {
    const added = await saveLineupRow(homeWin(), formData({ side: "home", newName: "Viesis Spēlētājs", newBirthdate: "14.03.2011", number: "77" }), afterCommit);
    assert.ok("ok" in added, JSON.stringify(added));
    const [lineup] = await db.select().from(schema.gameLineups).where(eq(schema.gameLineups.id, added.ok.id));
    const [player] = await db.select().from(schema.players).where(eq(schema.players.id, lineup.playerId));
    assert.deepEqual([player.name, player.birthdate, player.status, player.isVisible], ["Viesis Spēlētājs", "2011-03-14", "external", false]);
    assert.ok("error" in await saveLineupRow(homeWin(), formData({ side: "home", newName: "Bez datuma" }), afterCommit));
    assert.ok("error" in await saveLineupRow(homeWin(), formData({ side: "home", playerId: String(data.players.senior), newName: "Abi" }), afterCommit));
  });

  test("a new player with the name and birthdate of one already in the club is refused, pointing to the list", async () => {
    const before = await db.$count(schema.players);
    const refused = await saveLineupRow(homeWin(), formData({ side: "home", newName: "Pēteris Paraugs", newBirthdate: "14.03.2011" }), afterCommit);
    assert.ok("error" in refused && /jau ir klubā/.test(refused.error));
    assert.equal(await db.$count(schema.players), before);
    assert.ok("ok" in await saveLineupRow(homeWin(), formData({ side: "home", newName: "Pēteris Paraugs", newBirthdate: "01.01.2012" }), afterCommit), "a namesake of another age is a new player");
  });

  test("an opponent's side has no lineup of ours", async () => {
    const refused = await saveLineupRow(homeWin(), formData({ side: "away", playerId: String(data.players.senior) }), afterCommit);
    assert.ok("error" in refused && /pretinieka puse/.test(refused.error));
  });
});

describe("staff and referees", () => {
  test("a coach can lead both of our entries in one game; the same coach twice on one side is refused", async () => {
    const home = await saveGameStaffRow(derby(), formData({ side: "home", staffId: String(data.staff.coach), roleText: "Galvenais treneris" }), afterCommit);
    const away = await saveGameStaffRow(derby(), formData({ side: "away", staffId: String(data.staff.coach), roleText: "Galvenais treneris" }), afterCommit);
    assert.ok("ok" in home && "ok" in away);
    const twice = await saveGameStaffRow(derby(), formData({ side: "home", staffId: String(data.staff.coach) }), afterCommit);
    assert.ok("error" in twice && /jau ir pievienots/.test(twice.error));
    assert.ok("ok" in await removeGameStaffRow(away.ok.id, afterCommit));
  });

  test("a new person with the name of one already in the staff is refused, pointing to the list", async () => {
    const [coach] = await db.select().from(schema.staff).where(eq(schema.staff.id, data.staff.coach));
    const before = await db.$count(schema.staff);
    const refused = await saveGameStaffRow(homeWin(), formData({ side: "home", newName: coach.name }), afterCommit);
    assert.ok("error" in refused && /jau ir vadības sarakstā/.test(refused.error));
    assert.equal(await db.$count(schema.staff), before);
  });

  test("an unknown person is made a hidden staff record without a birthdate", async () => {
    const added = await saveGameStaffRow(homeWin(), formData({ side: "home", newName: "Jauns Palīgs", roleText: "Palīgtrenere" }), afterCommit);
    assert.ok("ok" in added, JSON.stringify(added));
    const [row] = await db.select().from(schema.gameStaff).where(eq(schema.gameStaff.id, added.ok.id));
    const [person] = await db.select().from(schema.staff).where(eq(schema.staff.id, row.staffId));
    assert.deepEqual([person.name, person.birthdate, person.status, person.isVisible, row.roleText], ["Jauns Palīgs", null, "external", false, "Palīgtrenere"]);
    assert.ok("error" in await saveGameStaffRow(homeWin(), formData({ side: "away", staffId: String(data.staff.coach) }), afterCommit));
  });

  test("referees: a name with a role, in the order added", async () => {
    const first = await saveReferee(homeWin(), formData({ name: "Tiesnesis Viens", roleText: "Galvenais tiesnesis" }), afterCommit);
    const second = await saveReferee(homeWin(), formData({ name: "Tiesnesis Divi" }), afterCommit);
    assert.ok("ok" in first && "ok" in second);
    assert.ok("error" in await saveReferee(homeWin(), formData({ name: " " }), afterCommit));
    const rows = await db.select().from(schema.gameReferees).where(eq(schema.gameReferees.gameId, homeWin())).orderBy(asc(schema.gameReferees.id));
    assert.deepEqual(rows.map((row) => [row.name, row.roleText]), [["Tiesnesis Viens", "Galvenais tiesnesis"], ["Tiesnesis Divi", null]]);
    assert.ok("ok" in await removeReferee(first.ok.id, afterCommit));
  });
});

describe("the role of a staff or referee row", () => {
  test("is changed in the row; empty clears it", async () => {
    const staffRow = await saveGameStaffRow(data.games.homeWin, formData({ side: "home", newName: "Lomas Pārbaude", roleText: "Treneris" }), afterCommit);
    const referee = await saveReferee(data.games.homeWin, formData({ name: "Tiesnesis Trīs" }), afterCommit);
    assert.ok("ok" in staffRow && "ok" in referee);

    const mark = await journalMark();
    assert.ok("ok" in await updateGameStaffRole(staffRow.ok.id, formData({ roleText: " Ārsts " }), afterCommit));
    assert.ok("ok" in await updateRefereeRole(referee.ok.id, formData({ roleText: "Līnijtiesnesis" }), afterCommit));
    assert.deepEqual(journalSummary(await journalSince(mark)), ["game_staff update", "game_referees update"]);
    const [stored] = await db.select().from(schema.gameStaff).where(eq(schema.gameStaff.id, staffRow.ok.id));
    assert.equal(stored.roleText, "Ārsts");

    assert.ok("ok" in await updateGameStaffRole(staffRow.ok.id, formData({ roleText: "" }), afterCommit));
    const [cleared] = await db.select().from(schema.gameStaff).where(eq(schema.gameStaff.id, staffRow.ok.id));
    assert.equal(cleared.roleText, null);
  });
});
