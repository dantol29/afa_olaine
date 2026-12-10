import assert from "node:assert/strict";
import { before, describe, test } from "node:test";

import { eq, gt } from "drizzle-orm";

import { rosterVersion, saveRosterChanges } from "@/app/admin/(protected)/komandas/roster-writes";
import { entryRosterVersion, saveEntryRosterChanges } from "@/app/admin/(protected)/cempionati/entry-roster-writes";
import {
  eventVersion, gameStaffVersion, lineupVersion, refereeVersion, saveGameStaffChanges, saveLineupChanges, saveProtocolChanges,
} from "@/app/admin/(protected)/speles/protocol-writes";
import { roleVersion, saveRoleChanges } from "@/app/admin/(protected)/vadiba/staff-writes";
import * as schema from "@/db/schema";
import { parseBatch } from "@/lib/admin-batch";
import {
  draftField, keepChangedRows, MAX_BATCH_UPLOAD_BYTES, ORDER_FIELD, orderVersion, rowNames, summarizeBatch, TOUCHED_FIELD, UPLOAD_LIMIT_TEXT,
  versionField,
} from "@/lib/admin-batch-fields";
import { type AuditRow, readEntryRosterHistory, readGameHistory } from "@/lib/sync/solve/history";

import { filesIn, journalMark, journalSince, journalSummary, pngFile } from "../../test/admin-content";
import { addedRow, changedRow, removedRow } from "../../test/admin-rows";
import { applySchema, db } from "../../test/db";
import { type Dataset, insertDataset } from "../../test/dataset";
import { formData } from "../../test/form";

// The one save of a table tab, on made-up data: all rows or none, every refused row named, only changed rows written
// and journaled, and the sync's reading of the admin's edits unchanged.

let data: Dataset;
let commits = 0;
const afterCommit = () => { commits += 1; };

before(async () => {
  await applySchema();
  data = await insertDataset(db);
});

const NOW = Date.now();

async function newGame(date: string) {
  const [game] = await db.insert(schema.games).values({
    homeEntryId: data.entries.first, awayOpponentId: data.opponents.paraugciems, venueId: data.venues.stadium, date, startTime: "10:00", createdAt: NOW,
  }).returning();
  return game.id;
}

async function addEvents(gameId: number, ...names: string[]) {
  return db.insert(schema.gameEvents).values(names.map((playerName, sequence) => (
    { gameId, kind: "goal" as const, side: "home" as const, playerName, minute: 10 + sequence, sequence, createdAt: NOW }
  ))).returning();
}

const eventsOf = async (gameId: number) => (await db.select().from(schema.gameEvents).where(eq(schema.gameEvents.gameId, gameId)))
  .sort((a, b) => (a.sequence ?? 0) - (b.sequence ?? 0));

/** An event's fields as the tab sends them. */
const eventForm = (playerName: string, minute: string, extra: Record<string, string> = {}) =>
  formData({ kind: "goal", side: "home", playerName, minute, ...extra });

async function historyRows(since: number): Promise<AuditRow[]> {
  const rows = await db.select().from(schema.auditLog).where(gt(schema.auditLog.id, since));
  return rows.map((row) => ({
    id: row.id, actor: row.actor, tableName: row.tableName, action: row.action,
    before: row.beforeJson ? JSON.parse(row.beforeJson) : null, after: row.afterJson ? JSON.parse(row.afterJson) : null,
  }));
}

describe("what a tab sends", () => {
  const change = (name: string, patch: Partial<Parameters<typeof summarizeBatch>[0][number]> = {}) =>
    ({ name, label: "Numurs", group: "Jānis", listed: true, values: ["2"], before: "1", after: "2", ...patch });

  test("only changed rows go, with their versions; a row that only moved sends just its place", () => {
    const removed = new Map([["e3", "Trešā"]]);
    const summary = summarizeBatch([
      change("u:e1:minute"),
      change("u:e2:sequence", { label: "Vieta sarakstā", before: "2", after: "1" }),
      // A deleted row's fields are disabled, so they read as emptied: not an edit of its own.
      change("u:e3:minute", { values: [], after: "—" }),
    ], [], removed, ["sequence"]);
    assert.equal(summary.count, 3);
    assert.deepEqual(summary.lines.map((line) => [line.group, line.after]), [["Jānis", "2"], ["Jānis", "1"], ["Trešā", "Dzēst"]]);

    const form = new FormData();
    for (const key of ["e1", "e2", "e3", "e4"]) {
      form.append(`u:${key}:minute`, "5");
      form.append(`u:${key}:sequence`, "0");
      form.append(versionField(key), "v");
    }
    const sent = keepChangedRows(form, summary, removed, ["sequence"]);
    assert.deepEqual([...sent.keys()].sort(), [TOUCHED_FIELD, TOUCHED_FIELD, "u:e1:minute", "u:e1:sequence", "u:e2:sequence", "v:e1", "v:e2", "v:e3"]);
  });

  test("a renumbering that leaves a row in its place is sent but not listed; new files add up", () => {
    const summary = summarizeBatch([
      change("u:e1:sequence", { before: "1", after: "1" }),
      change("u:r1:photo", { values: ["a.png:3000000"] }),
      change("u:r2:photo", { values: ["b.png:2500000"] }),
    ], [{ kind: "r", key: "new-1", label: "Jauns", summary: "esošs", values: { playerId: "1" } }], new Map(), ["sequence"]);
    assert.equal(summary.count, 3);
    assert.ok(summary.touched.has("e1"));
    assert.deepEqual([...summary.edited].sort(), ["r1", "r2"]);
    assert.equal(summary.uploadBytes, 5_500_000);
  });

  test("a request with an unknown kind, a row without its version or a strange new key is refused whole", () => {
    assert.equal(parseBatch(formData({ [TOUCHED_FIELD]: "x1", "v:x1": "v" }), ["r"]), null);
    assert.equal(parseBatch(formData({ [TOUCHED_FIELD]: "r1" }), ["r"]), null);
    assert.equal(parseBatch(formData({ "n:r:7:name": "A" }), ["r"]), null);
    assert.equal(parseBatch(formData({ "d:r0": "1", "v:r0": "v" }), ["r"]), null);
  });

  test("new rows keep the order they were added in; a deleted row's edits are dropped", () => {
    const ops = parseBatch(formData({
      [draftField("r", "new-10", "name")]: "B", [draftField("r", "new-2", "name")]: "A",
      [TOUCHED_FIELD]: "r1", "d:r1": "1", "v:r1": "v", "u:r1:name": "C",
    }), ["r"])!;
    assert.deepEqual(ops.added.map((row) => row.data.get("name")), ["A", "B"]);
    assert.deepEqual([ops.removed.length, ops.updated.length], [1, 0]);
  });
});

describe("the names of rows", () => {
  test("namesakes are told apart by the hint, and by place when the hint is the same", () => {
    const names = rowNames([
      { id: 1, name: "Jānis", hint: "2010" }, { id: 2, name: "Jānis", hint: "2012" }, { id: 3, name: "Pēteris", hint: "2011" },
      { id: 4, name: "Anna" }, { id: 5, name: "Anna" },
    ]);
    assert.deepEqual([...names.values()], ["Jānis (2010)", "Jānis (2012)", "Pēteris", "Anna (№ 4)", "Anna (№ 5)"]);
  });
});

describe("all rows or none", () => {
  test("a mixed save writes exactly its changes, each journaled as the admin's, and runs the after-save step once", async () => {
    const gameId = await newGame("2026-03-01");
    const [first, second, third] = await addEvents(gameId, "A", "B", "C");
    const form = changedRow(`e${first.id}`, eventVersion(first), eventForm("A", "55"));
    // Touched, but the same as stored: nothing to write.
    changedRow(`e${second.id}`, eventVersion(second), eventForm("B", "11"), form);
    removedRow(`e${third.id}`, eventVersion(third), form);
    addedRow("e", eventForm("D", "80"), "new-1", form);
    const mark = await journalMark();
    commits = 0;
    const result = await saveProtocolChanges(gameId, form, afterCommit);
    assert.ok("ok" in result, JSON.stringify(result));
    assert.equal(commits, 1);
    const journal = await journalSince(mark);
    assert.deepEqual(journalSummary(journal), ["game_events delete", "game_events update", "game_events create"]);
    assert.ok(journal.every((row) => row.actor === "admin"));
    assert.deepEqual((await eventsOf(gameId)).map((event) => [event.playerName, event.minute]), [["A", 55], ["B", 11], ["D", 80]]);
    assert.equal(readGameHistory(await historyRows(mark)).protocolManual, true);
  });

  test("one bad row stops everything: no data, no journal, no after-save step; every bad row is named", async () => {
    const gameId = await newGame("2026-03-02");
    const [first, second] = await addEvents(gameId, "A", "B");
    const form = changedRow(`e${first.id}`, eventVersion(first), eventForm("A", "55"));
    removedRow(`e${second.id}`, eventVersion(second), form);
    addedRow("e", eventForm("Labs", "1"), "new-1", form);
    addedRow("e", eventForm("Slikts", "x"), "new-2", form);
    addedRow("e", formData({ kind: "goal", side: "home", addedMinutes: "3" }), "new-3", form);
    const mark = await journalMark();
    commits = 0;
    const result = await saveProtocolChanges(gameId, form, afterCommit);
    assert.ok("error" in result);
    assert.equal(result.error, "Nekas nav saglabāts: 2 rindās ir kļūdas.");
    assert.deepEqual(Object.keys(result.rowErrors ?? {}).sort(), ["new-2", "new-3"]);
    assert.equal(commits, 0);
    assert.deepEqual(await journalSince(mark), []);
    assert.deepEqual((await eventsOf(gameId)).map((event) => [event.playerName, event.minute]), [["A", 10], ["B", 11]]);
  });

  test("a row changed since the screen was opened, or replaced by the sync, refuses the save under its own key", async () => {
    const gameId = await newGame("2026-03-03");
    const [first, second, third] = await addEvents(gameId, "A", "B", "C");
    await db.update(schema.gameEvents).set({ minute: 44 }).where(eq(schema.gameEvents.id, first.id));
    // The sync replaces a protocol by deleting its lines and writing new ones.
    await db.delete(schema.gameEvents).where(eq(schema.gameEvents.id, second.id));
    const form = changedRow(`e${first.id}`, eventVersion(first), eventForm("A", "55"));
    removedRow(`e${second.id}`, eventVersion(second), form);
    changedRow(`e${third.id}`, eventVersion(third), eventForm("C", "66"), form);
    const mark = await journalMark();
    const result = await saveProtocolChanges(gameId, form, afterCommit);
    assert.ok("error" in result);
    assert.deepEqual(Object.keys(result.rowErrors ?? {}).sort(), [`e${first.id}`, `e${second.id}`].sort());
    assert.match(result.rowErrors![`e${first.id}`], /kopš atvēršanas/);
    assert.deepEqual(await journalSince(mark), []);
  });

  test("a row of another game counts as gone", async () => {
    const [other] = await addEvents(await newGame("2026-03-04"), "Cita");
    const gameId = await newGame("2026-03-05");
    const result = await saveProtocolChanges(gameId, removedRow(`e${other.id}`, eventVersion(other)), afterCommit);
    assert.ok("error" in result && result.rowErrors?.[`e${other.id}`]);
    assert.equal(await db.$count(schema.gameEvents, eq(schema.gameEvents.id, other.id)), 1);
  });

  test("a save with nothing in it, and one whose rows are as stored, write nothing and do not make a protocol manual", async () => {
    const gameId = await newGame("2026-03-06");
    const [first] = await addEvents(gameId, "A");
    const [lineup] = await db.insert(schema.gameLineups).values({ gameId, side: "home", playerId: data.players.goalkeeper, number: 1, createdAt: NOW }).returning();
    const mark = await journalMark();
    assert.ok("ok" in await saveProtocolChanges(gameId, new FormData(), afterCommit));
    assert.ok("ok" in await saveProtocolChanges(gameId, changedRow(`e${first.id}`, eventVersion(first), eventForm("A", "10")), afterCommit));
    assert.ok("ok" in await saveLineupChanges(gameId, changedRow(`l${lineup.id}`, lineupVersion(lineup), formData({ number: "1" })), afterCommit));
    assert.ok("ok" in await saveGameStaffChanges(gameId, new FormData(), afterCommit));
    assert.deepEqual(await journalSince(mark), []);
    assert.equal(readGameHistory(await historyRows(mark)).protocolManual, false);
  });

  test("a player taken out and added again in the same save passes: the new row replaces the old one", async () => {
    const gameId = await newGame("2026-03-07");
    const [row] = await db.insert(schema.gameLineups).values({ gameId, side: "home", playerId: data.players.goalkeeper, number: 1, createdAt: NOW }).returning();
    const form = removedRow(`l${row.id}`, lineupVersion(row));
    addedRow("l", formData({ side: "home", playerId: String(data.players.goalkeeper), number: "12" }), "new-1", form);
    const mark = await journalMark();
    assert.ok("ok" in await saveLineupChanges(gameId, form, afterCommit));
    assert.deepEqual(journalSummary(await journalSince(mark)), ["game_lineups delete", "game_lineups create"]);

    // Without the removal the same addition is refused, and so is the same player twice among the new rows.
    const again = await saveLineupChanges(gameId, addedRow("l", formData({ side: "home", playerId: String(data.players.goalkeeper) })), afterCommit);
    assert.ok("error" in again && /jau ir spēles sastāvā/.test(again.rowErrors?.["new-1"] ?? ""));
    const twice = addedRow("l", formData({ side: "home", playerId: String(data.players.namesakeOlder) }), "new-1");
    addedRow("l", formData({ side: "home", playerId: String(data.players.namesakeOlder) }), "new-2", twice);
    const refused = await saveLineupChanges(gameId, twice, afterCommit);
    assert.ok("error" in refused && refused.rowErrors?.["new-2"]);
    assert.equal(await db.$count(schema.gameLineups, eq(schema.gameLineups.gameId, gameId)), 1);
  });
});

describe("two kinds of rows on one tab", () => {
  test("a staff role changed and a referee deleted are one save; a refused referee keeps the staff edit unwritten", async () => {
    const gameId = await newGame("2026-03-08");
    const [coach] = await db.insert(schema.gameStaff).values({ gameId, side: "home", staffId: data.staff.coach, roleText: "Treneris", createdAt: NOW }).returning();
    const [referee] = await db.insert(schema.gameReferees).values({ gameId, name: "Tiesnesis", createdAt: NOW }).returning();
    const form = () => {
      const request = changedRow(`s${coach.id}`, gameStaffVersion(coach), formData({ roleText: "Ārsts" }));
      return removedRow(`j${referee.id}`, refereeVersion(referee), request);
    };
    const bad = addedRow("j", formData({ name: "" }), "new-1", form());
    let mark = await journalMark();
    assert.ok("error" in await saveGameStaffChanges(gameId, bad, afterCommit));
    assert.deepEqual(await journalSince(mark), []);
    mark = await journalMark();
    assert.ok("ok" in await saveGameStaffChanges(gameId, form(), afterCommit));
    assert.deepEqual(journalSummary(await journalSince(mark)), ["game_referees delete", "game_staff update"]);
  });
});

describe("a protocol line naming a player where the screen has no list", () => {
  const eventRow = async (id: number) => (await db.select().from(schema.gameEvents).where(eq(schema.gameEvents.id, id)))[0];
  // What the screen sends there: no playerId or secondPlayerId at all, only the empty text fields.
  const sent = (extra: Record<string, string>) => formData({ playerName: "", secondPlayerName: "", addedMinutes: "", second: "", ...extra });

  test("an edit of something else keeps the players; a typed name or another side replaces them", async () => {
    const gameId = await newGame("2026-04-10");
    const [player, other] = await db.select({ id: schema.players.id }).from(schema.players).limit(2);
    const [goal] = await db.insert(schema.gameEvents).values({
      gameId, kind: "goal", side: "away", playerId: player.id, secondPlayerId: other.id, minute: 10, sequence: 0, createdAt: NOW,
    }).returning();
    const save = async (values: Record<string, string>) => {
      const result = await saveProtocolChanges(gameId, changedRow(`e${goal.id}`, eventVersion(await eventRow(goal.id)), sent(values)), afterCommit);
      assert.ok("ok" in result, JSON.stringify(result));
      const { playerId, playerName, secondPlayerId, minute } = await eventRow(goal.id);
      return [playerId, playerName, secondPlayerId, minute];
    };
    assert.deepEqual(await save({ kind: "goal", side: "away", minute: "11" }), [player.id, null, other.id, 11]);
    assert.deepEqual(await save({ kind: "own_goal", side: "home", minute: "11" }), [player.id, null, null, 11], "the same side's person; an own goal has no second");
    assert.deepEqual(await save({ kind: "goal", side: "away", minute: "11", playerName: "Viesis" }), [null, "Viesis", null, 11]);
  });

  test("an own goal of ours keeps its stored scorer; moved to the other side it does not", async () => {
    const gameId = await newGame("2026-04-11");
    const [player] = await db.select({ id: schema.players.id }).from(schema.players).limit(1);
    const [goal] = await db.insert(schema.gameEvents).values({
      gameId, kind: "own_goal", side: "home", playerId: player.id, minute: 20, sequence: 0, createdAt: NOW,
    }).returning();
    const edit = async (values: Record<string, string>) => {
      const result = await saveProtocolChanges(gameId, changedRow(`e${goal.id}`, eventVersion(await eventRow(goal.id)), sent(values)), afterCommit);
      assert.ok("ok" in result, JSON.stringify(result));
      return (await eventRow(goal.id)).playerId;
    };
    assert.equal(await edit({ kind: "own_goal", side: "home", minute: "21" }), player.id);
    assert.equal(await edit({ kind: "own_goal", side: "away", minute: "21" }), null);
  });
});

const orderVersionOf = (...rows: { id: number; sequence: number | null }[]) => orderVersion(rows.map((row) => ({ id: row.id, place: row.sequence })));

describe("reordering", () => {
  test("only the lines that change place are written; a new line takes the place given to it", async () => {
    const gameId = await newGame("2026-04-01");
    const [first, second, third] = await addEvents(gameId, "A", "B", "C");
    const form = changedRow(`e${second.id}`, eventVersion(second), formData({ sequence: "2" }));
    changedRow(`e${third.id}`, eventVersion(third), formData({ sequence: "3" }), form);
    addedRow("e", eventForm("Jauns", "5", { sequence: "1" }), "new-1", form);
    form.set(ORDER_FIELD, orderVersionOf(first, second, third));
    const mark = await journalMark();
    assert.ok("ok" in await saveProtocolChanges(gameId, form, afterCommit));
    assert.deepEqual(journalSummary(await journalSince(mark)), ["game_events update", "game_events update", "game_events create"]);
    assert.deepEqual((await eventsOf(gameId)).map((event) => event.playerName), ["A", "Jauns", "B", "C"]);
  });

  test("a list that gained or lost a line since it was shown is not renumbered", async () => {
    const gameId = await newGame("2026-04-02");
    const [first, second] = await addEvents(gameId, "A", "B");
    const shown = orderVersionOf(first, second);
    await addEvents(gameId, "Ielādēts");
    const form = changedRow(`e${first.id}`, eventVersion(first), formData({ sequence: "1" }));
    changedRow(`e${second.id}`, eventVersion(second), formData({ sequence: "0" }), form);
    form.set(ORDER_FIELD, shown);
    const mark = await journalMark();
    const result = await saveProtocolChanges(gameId, form, afterCommit);
    assert.ok("error" in result && result.error === "Saraksts mainījies; pārlādējiet lapu.");
    assert.deepEqual(await journalSince(mark), []);
  });

  test("nor is one another writer renumbered meanwhile, even in a line this save does not send", async () => {
    const gameId = await newGame("2026-04-03");
    const [first, second, third] = await addEvents(gameId, "A", "B", "C");
    const shown = orderVersionOf(first, second, third);
    await db.update(schema.gameEvents).set({ sequence: -1 }).where(eq(schema.gameEvents.id, third.id));
    const form = changedRow(`e${first.id}`, eventVersion(first), formData({ sequence: "1" }));
    changedRow(`e${second.id}`, eventVersion(second), formData({ sequence: "0" }), form);
    form.set(ORDER_FIELD, shown);
    const mark = await journalMark();
    const result = await saveProtocolChanges(gameId, form, afterCommit);
    assert.ok("error" in result && result.error === "Saraksts mainījies; pārlādējiet lapu.");
    assert.deepEqual(await journalSince(mark), []);
  });

  test("two roles cannot swap names in one save, and nothing of the save is kept", async () => {
    const roles = await db.insert(schema.staffRoles).values([{ name: "Viens", createdAt: NOW }, { name: "Divi", createdAt: NOW }]).returning();
    const form = changedRow(`r${roles[0].id}`, roleVersion(roles[0]), formData({ name: "Divi" }));
    changedRow(`r${roles[1].id}`, roleVersion(roles[1]), formData({ name: "Viens" }), form);
    const mark = await journalMark();
    const result = await saveRoleChanges(form, afterCommit);
    assert.ok("error" in result && /divās reizēs/.test(result.rowErrors?.[`r${roles[0].id}`] ?? ""));
    assert.deepEqual(await journalSince(mark), []);
  });
});

describe("rosters", () => {
  test("an entry's number changed in the table counts as the admin's own value; an untouched row does not", async () => {
    const rows = await db.select().from(schema.entryRosters).where(eq(schema.entryRosters.entryId, data.entries.first));
    assert.ok(rows.length >= 2);
    const mark = await journalMark();
    const form = changedRow(`r${rows[0].id}`, entryRosterVersion(rows[0]), formData({ number: "88", position: rows[0].position ?? "" }));
    assert.ok("ok" in await saveEntryRosterChanges(data.entries.first, form, afterCommit));
    const journal = await historyRows(mark);
    assert.deepEqual(journal.map((row) => row.tableName), ["entry_rosters"]);
    assert.deepEqual(readEntryRosterHistory(journal), ["number"]);
  });

  test("the photos of a refused save are deleted, and more than 5 MB of them is refused before anything is stored", async () => {
    const [row] = await db.select().from(schema.teamRosters)
      .where(eq(schema.teamRosters.teamId, data.teams.footballU15));
    const filesBefore = filesIn("players").length;
    const mark = await journalMark();
    const fields = new FormData();
    fields.set("number", "7");
    fields.set("photo", pngFile(600, 800));
    const form = changedRow(`r${row.id}`, rosterVersion(row), fields);
    addedRow("r", formData({ name: "Bez datuma", birthdate: "", status: "active" }), "new-1", form);
    const refused = await saveRosterChanges(row.teamId, row.seasonId, form, afterCommit);
    assert.ok("error" in refused && refused.rowErrors?.["new-1"]);
    assert.equal(filesIn("players").length, filesBefore);
    assert.deepEqual(await journalSince(mark), []);

    const large = new FormData();
    large.set("photo", new File([new Uint8Array(MAX_BATCH_UPLOAD_BYTES + 1)], "liels.png", { type: "image/png" }));
    assert.deepEqual(await saveRosterChanges(row.teamId, row.seasonId, changedRow(`r${row.id}`, rosterVersion(row), large), afterCommit), { error: UPLOAD_LIMIT_TEXT });
    assert.equal(filesIn("players").length, filesBefore);
  });

  test("a row taken out and its player added again in one save gives a fresh, empty row", async () => {
    const [row] = await db.select().from(schema.teamRosters).where(eq(schema.teamRosters.teamId, data.teams.footballU15));
    const form = removedRow(`r${row.id}`, rosterVersion(row));
    addedRow("r", formData({ playerId: String(row.playerId) }), "new-1", form);
    const mark = await journalMark();
    assert.ok("ok" in await saveRosterChanges(row.teamId, row.seasonId, form, afterCommit));
    assert.deepEqual(journalSummary(await journalSince(mark)), ["team_rosters delete", "team_rosters create"]);
  });
});
