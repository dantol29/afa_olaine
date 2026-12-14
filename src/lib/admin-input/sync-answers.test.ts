import assert from "node:assert/strict";
import { describe, test } from "node:test";

import { CHOICE_TEXTS } from "@/lib/sync/proposals/answer";
import { choiceFromDraft, INPUT_TEXTS, parseAnswer, parseBatch, parseCreateAll, parseRejectGroup, parseSaveCheck } from "./sync-answers";

// Input of the answers: what the browser sends becomes a checked Choice, or a message. All names are invented.

const player = { kind: "newPlayer", name: "  Jānis   Bērziņš ", birthdate: "05.03.2012.", status: "external", approximateDate: true };

describe("a draft becomes a choice", () => {
  test("a new player: the typed date becomes the stored ISO date, the name is tidied", () => {
    assert.deepEqual(choiceFromDraft(player), {
      choice: { kind: "newPlayer", name: "Jānis Bērziņš", birthdate: "2012-03-05", status: "external", approximateDate: true },
    });
  });

  test("a new player without a status starts as external, without the flag as not approximate", () => {
    const parsed = choiceFromDraft({ kind: "newPlayer", name: "Jānis Bērziņš", birthdate: "5.3.2012" });
    assert.deepEqual(parsed, { choice: { kind: "newPlayer", name: "Jānis Bērziņš", birthdate: "2012-03-05", status: "external", approximateDate: false } });
  });

  test("a new player needs a name, a real date and a known status", () => {
    assert.deepEqual(choiceFromDraft({ ...player, name: " " }), { error: CHOICE_TEXTS.name });
    assert.deepEqual(choiceFromDraft({ ...player, birthdate: "" }), { error: CHOICE_TEXTS.birthdate });
    assert.ok("error" in choiceFromDraft({ ...player, birthdate: "31.02.2012." }));
    assert.deepEqual(choiceFromDraft({ ...player, status: "banned" }), { error: CHOICE_TEXTS.status });
  });

  test("a new staff member needs a name and a status", () => {
    assert.deepEqual(choiceFromDraft({ kind: "newStaff", name: " Anna Ozola " }), { choice: { kind: "newStaff", name: "Anna Ozola", status: "external" } });
    assert.deepEqual(choiceFromDraft({ kind: "newStaff", name: "" }), { error: CHOICE_TEXTS.name });
  });

  test("a side needs home or away; a player of an opponent stays text", () => {
    assert.deepEqual(choiceFromDraft({ kind: "side", side: "home", playerId: 7 }), { choice: { kind: "side", side: "home", playerId: 7 } });
    assert.deepEqual(choiceFromDraft({ kind: "side", side: "away" }), { choice: { kind: "side", side: "away", playerId: null } });
    assert.deepEqual(choiceFromDraft({ kind: "side", side: null, playerId: null }), { error: CHOICE_TEXTS.side });
  });

  test("a new game: the time is normalised, a bad one refused; ids stay optional", () => {
    assert.deepEqual(choiceFromDraft({ kind: "newGame", time: "9:30" }), { choice: { kind: "newGame", sourceId: undefined, venueId: undefined, time: "09:30" } });
    assert.deepEqual(choiceFromDraft({ kind: "newGame", time: "25:00" }), { error: CHOICE_TEXTS.time });
    assert.deepEqual(choiceFromDraft({ kind: "newGame", venueId: 3 }), { choice: { kind: "newGame", sourceId: undefined, venueId: 3, time: undefined } });
    assert.deepEqual(choiceFromDraft({ kind: "newGame", venueId: 0 }), { error: CHOICE_TEXTS.invalid });
  });

  test("ids must be positive whole numbers; unknown kinds are refused", () => {
    assert.deepEqual(choiceFromDraft({ kind: "player", playerId: 4 }), { choice: { kind: "player", playerId: 4 } });
    assert.deepEqual(choiceFromDraft({ kind: "player", playerId: "4" }), { error: CHOICE_TEXTS.invalid });
    assert.deepEqual(choiceFromDraft({ kind: "opponent", opponentId: 0 }), { error: CHOICE_TEXTS.invalid });
    assert.deepEqual(choiceFromDraft({ kind: "pick", proposalId: 3 }), { error: CHOICE_TEXTS.invalid });
    assert.deepEqual(choiceFromDraft("newOpponent"), { error: INPUT_TEXTS.invalid });
    assert.deepEqual(choiceFromDraft(null), { error: INPUT_TEXTS.invalid });
  });

  test("the choices without data", () => {
    for (const kind of ["newOpponent", "newVenue", "cancelGame", "unlinkGame"]) assert.deepEqual(choiceFromDraft({ kind }), { choice: { kind } });
    assert.deepEqual(choiceFromDraft({ kind: "team", externalId: " 77 " }), { choice: { kind: "team", externalId: "77" } });
    assert.deepEqual(choiceFromDraft({ kind: "team", externalId: " " }), { error: CHOICE_TEXTS.invalid });
  });
});

describe("one answer", () => {
  test("a plain apply carries no choice; a reject needs only the proposal and the version", () => {
    assert.deepEqual(parseAnswer({ proposalId: 5, version: "abc" }), { ok: { proposalId: 5, version: "abc", choice: undefined } });
    assert.deepEqual(parseAnswer({ proposalId: 5, version: "abc", draft: null }), { ok: { proposalId: 5, version: "abc", choice: undefined } });
  });

  test("a draft is checked; a missing version or a wrong number is refused", () => {
    assert.deepEqual(parseAnswer({ proposalId: 5, version: "abc", draft: { kind: "venue", venueId: 2 } }), { ok: { proposalId: 5, version: "abc", choice: { kind: "venue", venueId: 2 } } });
    assert.deepEqual(parseAnswer({ proposalId: 5, version: "abc", draft: { kind: "venue", venueId: -2 } }), { error: CHOICE_TEXTS.invalid });
    assert.deepEqual(parseAnswer({ proposalId: 5, version: "" }), { error: INPUT_TEXTS.invalid });
    assert.deepEqual(parseAnswer({ proposalId: 0, version: "a" }), { error: INPUT_TEXTS.invalid });
    assert.deepEqual(parseAnswer({ proposalId: "5", version: "a" }), { error: INPUT_TEXTS.invalid });
    assert.deepEqual(parseAnswer(undefined), { error: INPUT_TEXTS.invalid });
  });
});

describe("a batch", () => {
  test("answers and versions by proposal number", () => {
    const parsed = parseBatch({ items: [
      { proposalId: 2, version: "v2", draft: { kind: "newOpponent" } },
      { proposalId: 9, version: "v9", draft: { kind: "player", playerId: 4 } },
    ] });
    assert.deepEqual(parsed, { ok: { answers: { 2: { kind: "newOpponent" }, 9: { kind: "player", playerId: 4 } }, versions: { 2: "v2", 9: "v9" } } });
  });

  test("a bad answer names its proposal; a question listed twice and an empty batch are refused", () => {
    assert.deepEqual(
      parseBatch({ items: [{ proposalId: 2, version: "v", draft: { kind: "newOpponent" } }, { proposalId: 3, version: "v", draft: { kind: "newPlayer", name: "", birthdate: "" } }] }),
      { error: CHOICE_TEXTS.name, proposalId: 3 },
    );
    assert.deepEqual(
      parseBatch({ items: [{ proposalId: 2, version: "v", draft: { kind: "newVenue" } }, { proposalId: 2, version: "v", draft: { kind: "newVenue" } }] }),
      { error: INPUT_TEXTS.twice, proposalId: 2 },
    );
    assert.deepEqual(parseBatch({ items: [] }), { error: INPUT_TEXTS.nothing });
    assert.deepEqual(parseBatch({ items: [{ proposalId: 2, version: "v" }] }), { error: INPUT_TEXTS.invalid, proposalId: 2 });
    assert.deepEqual(parseBatch({}), { error: INPUT_TEXTS.invalid });
  });
});

describe("«Izveidot visus jaunos»", () => {
  const views = [
    { id: 1, kind: "unknown_opponent", sourceId: 1, after: { name: "Svešie" } },
    { id: 2, kind: "unknown_opponent", sourceId: 2, after: { name: "svešie" } },
    { id: 3, kind: "unknown_opponent", sourceId: 3, after: { name: "Svešie" } },
    { id: 4, kind: "unknown_venue", sourceId: 1, after: { name: "Laukums" } },
    { id: 5, kind: "unknown_venue", sourceId: 2, after: { name: "Laukums" } },
    { id: 6, kind: "looks_like_us", sourceId: 1, after: { name: "Mūsu" } },
    { id: 7, kind: "unknown_person", sourceId: 1, after: {} },
  ];
  // Sources 1 and 2 play football, source 3 another sport.
  const sportOf = new Map([[1, 10], [2, 10], [3, 11]]);
  const items = (ids: number[]) => ({ items: ids.map((proposalId) => ({ proposalId, version: `v${proposalId}` })) });

  test("only unknown opponents and venues, by what the database says; one name in one sport is created once", () => {
    assert.deepEqual(parseCreateAll(items([1, 2, 3, 4, 5, 6, 7, 99]), views, sportOf), {
      ok: { answers: { 1: { kind: "newOpponent" }, 3: { kind: "newOpponent" }, 4: { kind: "newVenue" } }, versions: { 1: "v1", 3: "v3", 4: "v4" } },
    });
  });

  test("the lowest number represents the name, whatever the order of the list", () => {
    assert.deepEqual(Object.keys((parseCreateAll(items([5, 4, 2, 1]), views, sportOf) as { ok: { answers: object } }).ok.answers), ["1", "4"]);
  });

  test("nothing to create is an empty message, a malformed list is invalid", () => {
    assert.deepEqual(parseCreateAll(items([6]), views, sportOf), { error: "" });
    assert.deepEqual(parseCreateAll({ items: [{ proposalId: 1 }] }, views, sportOf), { error: INPUT_TEXTS.invalid });
    assert.deepEqual(parseCreateAll(null, views, sportOf), { error: INPUT_TEXTS.invalid });
  });
});

describe("«Noraidīt» of a card", () => {
  test("every proposal with its own version; a repeated one or a missing version is refused", () => {
    assert.deepEqual(parseRejectGroup({ items: [{ proposalId: 1, version: "a" }, { proposalId: 2, version: "b" }] }), { ok: { items: [{ proposalId: 1, version: "a" }, { proposalId: 2, version: "b" }] } });
    assert.deepEqual(parseRejectGroup({ items: [{ proposalId: 1, version: "a" }, { proposalId: 1, version: "a" }] }), { error: INPUT_TEXTS.twice });
    assert.deepEqual(parseRejectGroup({ items: [{ proposalId: 1 }] }), { error: INPUT_TEXTS.invalid });
    assert.deepEqual(parseRejectGroup({ items: [] }), { error: INPUT_TEXTS.invalid });
  });
});

test("a save after a check: the connection and the fingerprint", () => {
  assert.deepEqual(parseSaveCheck({ sourceId: 4, fingerprint: "abc" }), { sourceId: 4, fingerprint: "abc" });
  for (const input of [null, "4", { sourceId: "4", fingerprint: "abc" }, { sourceId: 0, fingerprint: "abc" }, { sourceId: 4, fingerprint: "" }, { sourceId: 4 }]) {
    assert.equal(parseSaveCheck(input), null);
  }
});
