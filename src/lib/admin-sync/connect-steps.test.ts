import assert from "node:assert/strict";
import { describe, test } from "node:test";

import { type ConnectLoad, type ConnectQuestion, connectState, finishWarning, isUnfinished } from "@/lib/admin-sync/connect-steps";

const GAME = { date: "2026-05-01", time: "12:00", home: "AFA Olaine", away: "FK Paraugs" };
const load = (startedAt: number, status = "success"): ConnectLoad =>
  ({ status, startedAt, finishedAt: status === "running" ? null : startedAt + 10, good: status === "success" || status === "partial" });
const question = (kind: string, status: string, more: Partial<ConnectQuestion> = {}): ConnectQuestion => ({
  sourceId: 1, kind, subjectKey: kind, status, createdAt: 105, resolvedAt: status === "open" ? null : 200, before: { games: [GAME] }, ...more,
});

describe("the step of connecting a source", () => {
  test("no questions at all: after the first load only the people step is left", () => {
    const state = connectState(1, [], [load(100)]);
    assert.equal(state.step, 5);
    assert.equal(state.waiting, null);
    assert.equal(isUnfinished(1, [], [load(100)]), false);
  });

  test("never loaded, or the only load failed: still at the link, and the failure is told", () => {
    assert.equal(connectState(1, [], []).step, 1);
    const failed = connectState(1, [], [load(100, "error")]);
    assert.equal(failed.step, 1);
    assert.equal(failed.trouble, "error");
  });

  test("the people step counts people, not their appearances in games", () => {
    const row = (subjectKey: string, status: string, person: string) => question("unknown_person", status, { subjectKey, person, before: null });
    const state = connectState(1, [
      row("who:entry:1|11", "applied", "player|janis"), row("who:game:2|a", "applied", "player|janis"),
      row("who:entry:1|12", "open", "player|peteris"), row("who:game:2|b", "open", "player|peteris"), row("who:game:3|b", "open", "player|peteris"),
    ], [load(100)]);
    assert.deepEqual(state.counts[5], { answered: 1, total: 2 });
  });

  test("opponents (and our team) before venues, venues before the load, people never block", () => {
    const venue = question("unknown_venue", "open");
    const person = question("unknown_person", "open", { before: null });
    for (const kind of ["unknown_opponent", "our_team_unknown"]) {
      assert.equal(connectState(1, [question(kind, "open"), venue], [load(100)]).step, 2, kind);
    }
    assert.equal(connectState(1, [question("unknown_opponent", "applied"), venue, person], [load(100)]).step, 3);
    const answered = [question("unknown_opponent", "applied"), question("unknown_venue", "applied"), person];
    const ready = connectState(1, answered, [load(100)]);
    assert.equal(ready.step, 4);
    assert.equal(ready.waiting?.games, 1);
    assert.deepEqual(ready.counts[2], { answered: 1, total: 1 });
    assert.deepEqual(ready.counts[5], { answered: 0, total: 1 });
    assert.equal(isUnfinished(1, answered, [load(100)]), true);
    assert.equal(connectState(1, answered, [load(100), load(300)]).step, 5);
  });

  test("a rejected blocking question passes its step and counts the games that will not be made", () => {
    const state = connectState(1, [question("unknown_opponent", "rejected")], [load(100)]);
    assert.equal(state.step, 5);
    assert.equal(state.notCreated, 1);
    assert.equal(state.noTeam, false);
    assert.equal(connectState(1, [question("our_team_unknown", "rejected")], [load(100)]).noTeam, true);
  });

  test("a load that failed after the answers keeps step 4; a partial one passes it and is told", () => {
    const answered = [question("unknown_opponent", "applied")];
    const failed = connectState(1, answered, [load(100), load(300, "error")]);
    assert.equal(failed.step, 4);
    assert.equal(failed.trouble, "error");
    const partial = connectState(1, answered, [load(100), load(300, "partial")]);
    assert.equal(partial.step, 5);
    assert.equal(partial.trouble, "partial");
  });

  test("a server restart mid-load: while the run may still write it is at work, later it is cut off and retried", () => {
    const answered = [question("unknown_opponent", "applied")];
    const loads = [load(100), load(300, "running")];
    const going = connectState(1, answered, loads, true);
    assert.equal(going.step, 4);
    assert.equal(going.trouble, null);
    const cutOff = connectState(1, answered, loads, false);
    assert.equal(cutOff.step, 4);
    assert.equal(cutOff.trouble, "interrupted");
  });

  test("an answer given through another connection settles this one's question", () => {
    const questions = [question("unknown_opponent", "outdated"), question("unknown_opponent", "applied", { sourceId: 2 })];
    const state = connectState(1, questions, [load(100)]);
    assert.equal(state.step, 4);
    assert.deepEqual(state.counts[2], { answered: 1, total: 1 });
  });

  test("a new opponent found by a later load is not an unfinished connection", () => {
    const later = [question("unknown_opponent", "open", { createdAt: 505 })];
    assert.equal(connectState(1, later, [load(100), load(500)]).step, 2);
    assert.equal(isUnfinished(1, later, [load(100), load(500)]), false);
  });

  test("when the first load could not tell our team, what the next one asks still belongs to connecting", () => {
    const questions = [question("our_team_unknown", "applied", { before: null }), question("unknown_opponent", "open", { createdAt: 305 })];
    assert.equal(isUnfinished(1, questions, [load(100), load(300)]), true);
  });
});

describe("«Pabeigt» of the people step", () => {
  test("nothing left and nothing unsaved: no window", () => {
    assert.equal(finishWarning(0, 0), null);
  });

  test("people left are told, in the singular for one", () => {
    assert.deepEqual(finishWarning(20, 0), { left: "Neatbildēti 20 cilvēki. Spēles tas neietekmē; atbildēt varēs sadaļā Ielāde → Pārbaude.", unsaved: null });
    assert.match(finishWarning(21, 0)!.left!, /^Neatbildēts 21 cilvēks\./);
    assert.match(finishWarning(11, 0)!.left!, /^Neatbildēti 11 cilvēki\./);
  });

  test("answers on the page that are not saved are warned about as lost", () => {
    assert.equal(finishWarning(3, 2)!.unsaved, "Atzīmētās vai ierakstītās, bet nesaglabātās atbildes pazudīs: 2.");
    assert.equal(finishWarning(0, 1)!.left, null);
  });
});
