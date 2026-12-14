import assert from "node:assert/strict";
import { describe, test } from "node:test";

import {
  changesByRow, changesText, describeRun, describeSourceRun, mergeChanges, NO_CHANGES, openQuestionsText, runChanges, sourceRunLine, statusLabel, formatRunShort,
} from "@/lib/admin-sync/run-format";
import { SEASON_YEAR_WARNING_HEAD } from "@/lib/rules/warnings";
import { WRITE_RIGHT_MS } from "@/lib/sync/run/limits";

const now = Date.UTC(2026, 5, 1);

test("a run older than its right to write reads as cut off, not as going on", () => {
  assert.equal(statusLabel({ status: "running", startedAt: now - 1000 }, { now }), "notiek");
  assert.equal(statusLabel({ status: "running", startedAt: now - WRITE_RIGHT_MS }, { now }), "pārtraukta");
});

test("a run that had no source to read does not read as a success", () => {
  assert.equal(statusLabel({ status: "success", startedAt: now }, { sourceCount: 0, now }), "nebija neviena avota");
  assert.equal(statusLabel({ status: "success", startedAt: now }, { sourceCount: 2, now }), "izdevās");
  assert.equal(statusLabel({ status: "success", startedAt: now }, { now }), "izdevās", "a connection's own row has no count");
  assert.equal(statusLabel({ status: "error", startedAt: now }, { sourceCount: 0, now }), "kļūda");
});

describe("a load named by its time", () => {
  test("day, month and the time of Riga, in winter and in summer", () => {
    assert.equal(formatRunShort(Date.UTC(2026, 11, 10, 19, 40)), "10.12. 21:40");
    assert.equal(formatRunShort(Date.UTC(2026, 5, 1, 21, 5)), "02.06. 00:05");
  });
});

const mark = (table: string, recordKey: string, action = "create") => ({ table, recordKey, action });
const changes = (part: Partial<typeof NO_CHANGES>) => ({ ...NO_CHANGES, ...part });

describe("what a run changed, read from the journal", () => {
  test("a new game is one game, whatever was written around it", () => {
    assert.deepEqual(runChanges([
      mark("games", "7"), mark("game_sources", "3"), mark("game_events", "1"), mark("games", "7", "update"),
    ]), changes({ newGames: 1 }));
  });

  test("an existing game is counted once, however many writes it took", () => {
    assert.deepEqual(runChanges([
      mark("games", "4", "update"), mark("game_events", "9", "delete"), mark("game_events", "10"), mark("games", "4", "update"),
    ]), changes({ changedGames: 1 }));
  });

  test("rosters and logos are not games", () => {
    assert.deepEqual(runChanges([
      mark("entry_rosters", "1"), mark("entry_rosters", "2"), mark("player_aliases", "5"), mark("entry_rosters", "3", "update"),
      mark("opponents", "8", "update"), mark("photos", "2"),
    ]), changes({ newInRoster: 2, changedInRoster: 1, logos: 1 }));
  });

  test("a write with no name of its own is still a change", () => {
    assert.deepEqual(runChanges([mark("game_sources", "3")]), changes({ other: true }));
    assert.deepEqual(runChanges([mark("player_aliases", "5")]), changes({ other: true }));
    assert.deepEqual(runChanges([]), NO_CHANGES);
    assert.deepEqual(runChanges([mark("games", "4", "delete")]), changes({ other: true }), "a deleted game is not nothing");
    assert.deepEqual(runChanges([mark("entry_rosters", "2", "delete")]), changes({ other: true }));
    assert.deepEqual(runChanges([mark("opponents", "8")]), changes({ other: true }), "a new opponent is not a logo");
  });

  test("Latvian number forms: 1, 21 and 101 are singular, 11 and 111 are not", () => {
    for (const count of [1, 21, 101]) assert.equal(changesText(changes({ newGames: count })), `pievienota ${count} spēle`);
    for (const count of [2, 11, 111]) assert.equal(changesText(changes({ newGames: count })), `pievienotas ${count} spēles`);
    assert.equal(changesText(changes({ changedGames: 1 })), "mainīta 1 spēle");
    assert.equal(changesText(changes({ changedGames: 3 })), "mainītas 3 spēles");
    assert.equal(changesText(changes({ newInRoster: 1, changedInRoster: 2, logos: 1, other: true })),
      "sastāvā pievienots 1 spēlētājs, sastāvā mainīti 2 spēlētāji, mainīts 1 pretinieka logo, citas izmaiņas");
    assert.equal(changesText(changes({ newInRoster: 2, changedInRoster: 1, logos: 2 })),
      "sastāvā pievienoti 2 spēlētāji, sastāvā mainīts 1 spēlētājs, mainīti 2 pretinieku logo");
    assert.equal(changesText(NO_CHANGES), null);
  });

  test("open questions", () => {
    assert.equal(openQuestionsText(1), "1 jautājums gaida atbildi");
    assert.equal(openQuestionsText(5), "5 jautājumi gaida atbildi");
    assert.equal(openQuestionsText(11), "11 jautājumi gaida atbildi");
  });

  test("each connection row gets the writes of its own connection inside its own time", () => {
    const at = (sourceId: number, createdAt: number, table = "games", recordKey = "1") => ({ ...mark(table, recordKey), sourceId, createdAt });
    const rows = [
      { id: 10, sourceId: 1, startedAt: 100, finishedAt: 200 },
      { id: 11, sourceId: 2, startedAt: 110, finishedAt: 200 },
      { id: 20, sourceId: 1, startedAt: 300, finishedAt: null },
    ];
    const found = changesByRow(rows, [at(1, 150), at(2, 90), at(1, 250), at(1, 350, "games", "2"), at(1, 350 + WRITE_RIGHT_MS, "games", "3")], 400);
    assert.deepEqual(found, { 10: changes({ newGames: 1 }), 11: NO_CHANGES, 20: changes({ newGames: 1 }) });
  });

  test("changes of several connections add up", () => {
    assert.deepEqual(mergeChanges([changes({ newGames: 1 }), changes({ newGames: 2, other: true })]), changes({ newGames: 3, other: true }));
  });
});

describe("what is said of one connection's row", () => {
  const row = { status: "success", startedAt: now, addedCount: 0, autoChangedCount: 0, proposalsCount: 0, errorText: null as string | null };
  const say = (part: Partial<typeof row>, found = NO_CHANGES) => describeSourceRun({ ...row, ...part }, found, now);

  test("a quiet one", () => {
    assert.deepEqual(say({}), { trouble: null, changes: null, asked: null, warning: null, quiet: true });
    assert.equal(sourceRunLine(say({})), "bez izmaiņām");
  });

  test("a failed or partial one says so, keeps what it did, and is never quiet", () => {
    assert.deepEqual(say({ status: "error", errorText: "HTTP 500" }), { trouble: "neizdevās: HTTP 500", changes: null, asked: null, warning: null, quiet: false });
    assert.equal(say({ status: "error" }).trouble, "neizdevās");
    assert.equal(sourceRunLine(say({ status: "partial", errorText: "trūkst lapu", addedCount: 1 }, changes({ newGames: 1 }))), "daļēji: trūkst lapu; pievienota 1 spēle");
    assert.equal(say({ status: "partial" }).quiet, false);
  });

  test("going on, and cut off", () => {
    assert.equal(sourceRunLine(say({ status: "running" })), "notiek");
    assert.equal(say({ status: "running" }).quiet, false);
    const old = describeSourceRun({ ...row, status: "running", startedAt: now - WRITE_RIGHT_MS }, NO_CHANGES, now);
    assert.equal(old.trouble, "pārtraukta");
  });

  test("the season-year warning is not a failure, and is not lost", () => {
    const warning = `${SEASON_YEAR_WARNING_HEAD}: 1`;
    assert.deepEqual(say({ errorText: warning }), { trouble: null, changes: null, asked: null, warning, quiet: false });
    assert.equal(say({ status: "partial", errorText: `trūkst lapu; ${warning}` }).trouble, "daļēji: trūkst lapu");
  });

  test("new questions and suggestions are not quiet", () => {
    assert.equal(say({ proposalsCount: 2 }).asked, "jauni jautājumi un ieteikumi: 2");
    assert.equal(say({ proposalsCount: 2 }).quiet, false);
  });

  test("the stored counts are not contradicted when the journal says nothing", () => {
    assert.equal(say({ addedCount: 2 }).changes, "pievienotas 2 spēles");
    assert.equal(say({ autoChangedCount: 2 }).changes, "citas izmaiņas");
    assert.equal(say({ autoChangedCount: 1 }, changes({ logos: 1 })).changes, "mainīts 1 pretinieka logo");
  });
});

describe("what is said of a whole run", () => {
  const run = { status: "success", startedAt: now, errorText: null as string | null, emailStatus: null as string | null, emailError: null as string | null };
  const say = (part: Partial<typeof run>, sourceCount = 2) => describeRun({ ...run, ...part }, sourceCount, now);

  test("nothing of its own to say", () => {
    for (const emailStatus of [null, "sent", "reserved"]) assert.deepEqual(say({ emailStatus }), { state: null, trouble: null, letter: null });
    assert.deepEqual(say({ status: "partial" }), { state: null, trouble: null, letter: null });
  });

  test("a failure of the whole load", () => {
    assert.equal(say({ status: "error", errorText: "kļūda: disk full" }).trouble, "neizdevās: disk full");
    assert.equal(say({ status: "error" }, 0).trouble, "neizdevās");
    assert.equal(say({ status: "running", startedAt: now - WRITE_RIGHT_MS }).trouble, "pārtraukta");
    assert.equal(say({ status: "running" }).state, "notiek");
    assert.equal(say({}, 0).state, "nebija neviena avota");
  });

  test("the letter only when it did not go", () => {
    assert.equal(say({ emailStatus: "failed", emailError: "pasta serveris neatbild" }).letter, "Vēstule netika nosūtīta: pasta serveris neatbild");
    assert.equal(say({ emailStatus: "failed" }).letter, "Vēstule netika nosūtīta");
    assert.equal(say({ emailStatus: "unknown" }).letter, "Nav zināms, vai vēstule nosūtīta");
  });
});
