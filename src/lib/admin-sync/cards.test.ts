import assert from "node:assert/strict";
import { describe, test } from "node:test";

import type { ProposalView } from "@/lib/sync/proposals/answer";
import { PROPOSAL_KINDS, type ProposalKind } from "@/lib/sync/types";
import {
  buildCards, canApply, cardReady, type CardLookups, draftReady, fieldOf, KIND_TITLES, protocolSummary, QUESTION_KINDS, SUGGESTION_KINDS, valueText,
} from "./cards";

// Which inputs each kind of question gets, how duplicates and disagreements are grouped, when an answer is complete.
// Invented names only.

const lookups: CardLookups = {
  connectionNames: { 1: "LFF · Black", 2: "LFF · Orange" },
  connectionInfo: { 1: { sportId: 10, championshipId: 20, enabled: true }, 2: { sportId: 10, championshipId: 20, enabled: true }, 3: { sportId: 10, championshipId: 20, enabled: false } },
  gameLabels: { 5: "2026-06-06 11:00, Black – Orange", 6: "2026-06-07 12:00, Black – Svešie" },
  venueNames: { 3: "Olaines laukums" },
  personCandidates: { 40: [{ id: 9, name: "Pēteris Kalniņš", birthdate: "2012-03-05", marks: ["datums aptuvens"] }] },
  sidePlayers: { 5: { home: [{ id: 1, name: "Ēriks Liepa" }], away: null } },
};

let nextId = 1;
const view = (kind: ProposalKind, patch: Partial<ProposalView> = {}): ProposalView => ({
  id: nextId++, sourceId: 1, gameId: null, kind, subjectKey: `${kind}-key`, message: "teksts", status: "open", before: null, after: null, version: `v${nextId}`, ...patch,
});
const only = (proposal: ProposalView, kinds: readonly ProposalKind[] = PROPOSAL_KINDS) => buildCards([proposal], kinds, lookups)[0];

describe("every kind has a screen, a title and inputs", () => {
  test("the two screens split the kinds without overlap and cover all of them", () => {
    assert.deepEqual([...QUESTION_KINDS, ...SUGGESTION_KINDS].sort(), [...PROPOSAL_KINDS].sort());
    assert.equal(new Set([...QUESTION_KINDS, ...SUGGESTION_KINDS]).size, PROPOSAL_KINDS.length);
    for (const kind of PROPOSAL_KINDS) assert.ok(KIND_TITLES[kind], kind);
  });

  test("the input type of each kind", () => {
    const person = { content: { rowKind: "event", name: "Pēteris Kalniņš" }, deferred: null, candidates: [] };
    const observations = { observations: [{ sourceId: 1, date: "2026-06-06", time: null, home: "Black", away: "Svešie", venueId: 3, venueText: "x" }] };
    const expectations: [ProposalView, string][] = [
      [view("manual_differs", { subjectKey: "game:5|startTime", before: "13:00", after: "11:00" }), "plain"],
      [view("late_change", { subjectKey: "game:5|round", before: 1, after: 2 }), "plain"],
      [view("protocol_changed", { subjectKey: "game:5|protocol" }), "plain"],
      [view("logo_manual", { before: null, after: "https://lff.lv/x.png" }), "plain"],
      [view("sources_disagree", { subjectKey: "game:5|date", before: "2026-06-06", after: { value: "2026-06-07", values: [] } }), "pick"],
      [view("game_missing", { gameId: 5 }), "missing"],
      [view("unknown_opponent", { after: { name: "Svešie" } }), "opponent"],
      [view("looks_like_us", { after: { name: "Black U15" } }), "opponent"],
      [view("id_conflict", { before: { byNumber: { kind: "entry", entryId: 8 } }, after: { name: "X" } }), "entryByNumber"],
      [view("unknown_venue", { after: { name: "Laukums" } }), "venue"],
      [view("our_team_unknown", { after: { teams: [{ name: "AFA Olaine", externalId: "77" }] } }), "team"],
      [view("unknown_person", { after: person }), "person"],
      [view("side_unknown", { gameId: 5, after: person }), "side"],
      [view("same_game", { before: { candidates: [{ gameId: 5 }] }, after: observations }), "sameGame"],
      [view("no_time", { after: observations }), "time"],
      [view("no_venue", { after: observations }), "newGameVenue"],
      [view("new_game_variant", { after: observations }), "variant"],
      [view("same_time", { after: observations }), "rejectOnly"],
      [view("roster_missing"), "rejectOnly"],
      [view("reread"), "rejectOnly"],
    ];
    assert.deepEqual(new Set(expectations.map(([proposal]) => proposal.kind)), new Set(PROPOSAL_KINDS), "every kind is covered here");
    for (const [proposal, type] of expectations) assert.equal(only(proposal).input.type, type, proposal.kind);
  });

  test("only the reject-only kinds cannot be applied", () => {
    const cards = PROPOSAL_KINDS.map((kind) => only(view(kind, { before: {}, after: {} })));
    assert.deepEqual(cards.filter((card) => !canApply(card)).map((card) => card.kind).sort(), ["reread", "roster_missing", "same_time"]);
  });
});

describe("grouping", () => {
  test("the same question of two connections is one card answered through the lowest id", () => {
    const first = view("unknown_opponent", { sourceId: 1, subjectKey: "opponent:1|lff|Svešie", after: { name: "Svešie" } });
    const second = view("unknown_opponent", { sourceId: 2, subjectKey: "opponent:1|lff|Svešie", after: { name: "Svešie" } });
    const other = view("unknown_opponent", { sourceId: 1, subjectKey: "opponent:1|lff|Cits", after: { name: "Cits" } });
    const cards = buildCards([second, other, first], QUESTION_KINDS, lookups);
    assert.equal(cards.length, 2);
    assert.deepEqual([cards[0].proposalId, cards[0].duplicates, cards[0].connections], [first.id, [{ proposalId: second.id, version: second.version }], ["LFF · Black", "LFF · Orange"]]);
  });

  test("the siblings of one disputed field are one card whose members are the choices", () => {
    const black = view("sources_disagree", { sourceId: 1, subjectKey: "game:5|venueId", before: 3, after: { value: 3, values: [] } });
    const orange = view("sources_disagree", { sourceId: 2, subjectKey: "game:5|venueId", before: 3, after: { value: 4, values: [] } });
    const [card, ...rest] = buildCards([orange, black], SUGGESTION_KINDS, lookups);
    assert.equal(rest.length, 0);
    assert.ok(card.input.type === "pick");
    assert.deepEqual(card.input.members.map((member) => [member.proposalId, member.version, member.connection, member.valueText]),
      [[black.id, black.version, "LFF · Black", "Olaines laukums"], [orange.id, orange.version, "LFF · Orange", "vieta 4"]]);
    assert.equal(card.becomes, "Olaines laukums / vieta 4");
  });

  test("a turned-off connection is never the representative and its rows are not shown", () => {
    const off = view("unknown_opponent", { sourceId: 3, subjectKey: "opponent:1|lff|Svešie", after: { name: "Svešie" } });
    const on = view("unknown_opponent", { sourceId: 2, subjectKey: "opponent:1|lff|Svešie", after: { name: "Svešie" } });
    const [card, ...rest] = buildCards([off, on], QUESTION_KINDS, lookups);
    assert.equal(rest.length, 0);
    assert.deepEqual([card.proposalId, card.duplicates, card.connections], [on.id, [], ["LFF · Orange"]]);
    assert.deepEqual(buildCards([off], QUESTION_KINDS, lookups), [], "nothing left to answer");
    const disputed = [off, on].map((row) => ({ ...row, kind: "sources_disagree" as const, subjectKey: "game:5|round", before: 1, after: { value: 2 } }));
    const [pick] = buildCards(disputed, SUGGESTION_KINDS, lookups);
    assert.ok(pick.input.type === "pick" && pick.input.members.length === 1 && pick.input.members[0].proposalId === on.id);
  });

  test("answered and closed proposals are not cards; kinds of the other screen are left out", () => {
    const closed = view("unknown_venue", { status: "applied" });
    const suggestion = view("manual_differs", { subjectKey: "game:5|round" });
    assert.deepEqual(buildCards([closed, suggestion], QUESTION_KINDS, lookups), []);
    assert.equal(buildCards([closed, suggestion], SUGGESTION_KINDS, lookups).length, 1);
  });
});

describe("what the inputs hold", () => {
  test("people: the candidates are the database's now, plus the ones the question had; a staff question is its own input", () => {
    const person = view("unknown_person", {
      id: 40, after: { content: { rowKind: "event", name: "Pēteris Kalniņš", birthDate: "2012-03-05" }, deferred: null, candidates: [{ id: 9, name: "Pēteris Kalniņš" }, { id: 11, name: "Cits" }] },
    });
    const card = only(person);
    assert.ok(card.input.type === "person");
    assert.deepEqual([card.input.staff, card.input.name, card.input.birthdate, card.input.candidates.map((candidate) => candidate.id)], [false, "Pēteris Kalniņš", "2012-03-05", [9, 11]]);
    const staff = only(view("unknown_person", { after: { content: { rowKind: "staff", name: "Anna Ozola" }, deferred: { rowKind: "staff", row: { name: "Anna Ozola" } }, candidates: [{ id: 3, name: "Anna O." }] } }));
    assert.ok(staff.input.type === "person");
    assert.deepEqual([staff.input.staff, staff.input.candidates.map((candidate) => candidate.id)], [true, [3]]);
  });

  test("people: a candidate the question had who no longer exists (merged away, deleted) is not offered", () => {
    const withExisting: CardLookups = { ...lookups, existingPeople: { players: [9], staff: [] } };
    const person = view("unknown_person", {
      id: 40, after: { content: { rowKind: "event", name: "Pēteris Kalniņš" }, deferred: null, candidates: [{ id: 9, name: "Pēteris Kalniņš" }, { id: 11, name: "Cits" }] },
    });
    const [card] = buildCards([person], PROPOSAL_KINDS, withExisting);
    assert.ok(card.input.type === "person");
    assert.deepEqual(card.input.candidates.map((candidate) => candidate.id), [9]);
    const staff = view("unknown_person", { after: { content: { rowKind: "staff", name: "Anna Ozola" }, deferred: { rowKind: "staff", row: { name: "Anna Ozola" } }, candidates: [{ id: 3, name: "Anna O." }] } });
    const [staffCard] = buildCards([staff], PROPOSAL_KINDS, withExisting);
    assert.ok(staffCard.input.type === "person");
    assert.deepEqual(staffCard.input.candidates, [], "staff ids are checked against staff");
  });

  test("a side question offers our players only on a side that is ours", () => {
    const card = only(view("side_unknown", { gameId: 5, after: { content: { rowKind: "event" } } }));
    assert.deepEqual(card.input, { type: "side", home: [{ id: 1, name: "Ēriks Liepa" }], away: null });
    assert.equal(card.gameLabel, "2026-06-06 11:00, Black – Orange");
  });

  test("an id conflict offers only the entry the number names", () => {
    assert.deepEqual(only(view("id_conflict", { before: { byNumber: { kind: "entry", entryId: 8 }, byName: { kind: "opponent", opponentId: 4 } } })).input,
      { type: "entryByNumber", entryId: 8, opponentId: 4, championshipId: 20 }, "the opponent the name names: its card's «Tā ir mūsu komanda»");
    assert.deepEqual(only(view("id_conflict", { before: { byNumber: { kind: "opponent", opponentId: 2 } } })).input,
      { type: "entryByNumber", entryId: null, opponentId: null, championshipId: 20 });
  });

  test("an opponent question knows the connection's sport and championship", () => {
    assert.deepEqual(only(view("unknown_opponent", { sourceId: 2, after: { name: "X" } })).input, { type: "opponent", sportId: 10, championshipId: 20 });
  });

  test("a same-game question lists the candidates by name", () => {
    const card = only(view("same_game", { before: { candidates: [{ gameId: 5 }, { gameId: 6 }, { gameId: 99 }] }, after: { observations: [] } }));
    assert.ok(card.input.type === "sameGame");
    assert.deepEqual(card.input.candidates.map((candidate) => candidate.label), ["2026-06-06 11:00, Black – Orange", "2026-06-07 12:00, Black – Svešie", "spēle 99"]);
  });

  test("a variant question names each connection's observation", () => {
    const card = only(view("new_game_variant", { after: { observations: [
      { sourceId: 1, date: "2026-06-06", time: "11:00", home: "Black", away: "Orange", venueId: 3, venueText: "x" },
      { sourceId: 2, date: "2026-06-06", time: "11:00", home: "Black", away: "Orange", venueId: null, venueText: "Cits laukums" },
    ] } }));
    assert.ok(card.input.type === "variant");
    assert.deepEqual(card.input.variants.map((variant) => variant.text), [
      "LFF · Black: 2026-06-06 11:00, Black – Orange, Olaines laukums", "LFF · Orange: 2026-06-06 11:00, Black – Orange, Cits laukums",
    ]);
  });
});

describe("texts of a difference", () => {
  test("a field's value: a venue by name, a score as 2:1, a protocol by its counts, empty as a dash", () => {
    assert.equal(fieldOf("game:5|venueId"), "venueId");
    assert.equal(fieldOf("opponent:1|lff|X"), null);
    assert.equal(valueText("venueId", 3, lookups.venueNames), "Olaines laukums");
    assert.equal(valueText("score", { home: 2, away: 1 }, lookups.venueNames), "2:1");
    assert.equal(valueText("round", null, lookups.venueNames), "—");
    assert.equal(valueText("extraTime", true, lookups.venueNames), "jā");
    assert.equal(protocolSummary({ events: [1, 2], lineups: [], staff: [1], referees: [1, 2, 3] }), "notikumi 2, sastāvs 0, vadība 1, tiesneši 3");
    assert.equal(valueText("protocol", { version: 2, rows: { events: [1], lineups: [], staff: [], referees: [] } }, lookups.venueNames), "notikumi 1, sastāvs 0, vadība 0, tiesneši 0");
  });

  test("a changed value shows was and becomes", () => {
    const card = only(view("manual_differs", { subjectKey: "game:5|startTime", before: "13:00", after: "11:00" }));
    assert.deepEqual([card.was, card.becomes], ["13:00", "11:00"]);
  });
});

describe("when an answer is complete", () => {
  test("ids need choosing, a new player needs a name and a date, a side needs a side", () => {
    assert.equal(draftReady(null), false);
    assert.equal(draftReady({ kind: "opponent", opponentId: 0 }), false);
    assert.equal(draftReady({ kind: "opponent", opponentId: 3 }), true);
    assert.equal(draftReady({ kind: "newPlayer", name: "Jānis", birthdate: "", status: "external", approximateDate: false }), false);
    assert.equal(draftReady({ kind: "newPlayer", name: "Jānis", birthdate: "05.03.2012.", status: "external", approximateDate: false }), true);
    assert.equal(draftReady({ kind: "newStaff", name: " ", status: "external" }), false);
    assert.equal(draftReady({ kind: "side", side: null, playerId: null }), false);
    assert.equal(draftReady({ kind: "newOpponent" }), true);
  });

  test("a plain card is always ready, a disagreement needs a pick, the new-game questions need their own field", () => {
    const plain = only(view("manual_differs", { subjectKey: "game:5|round" }));
    assert.equal(cardReady(plain, null, null), true);
    const pick = only(view("sources_disagree", { subjectKey: "game:5|round", after: { value: 1 } }));
    assert.equal(cardReady(pick, null, null), false);
    assert.equal(cardReady(pick, null, pick.proposalId), true);
    const time = only(view("no_time", { after: { observations: [] } }));
    assert.equal(cardReady(time, { kind: "newGame" }, null), false);
    assert.equal(cardReady(time, { kind: "newGame", time: "10:00" }, null), true);
    const variant = only(view("new_game_variant", { after: { observations: [] } }));
    assert.equal(cardReady(variant, { kind: "newGame", sourceId: 2 }, null), true);
    assert.equal(cardReady(variant, { kind: "newGame" }, null), false);
    const sameGame = only(view("same_game", { before: { candidates: [] }, after: { observations: [] } }));
    assert.equal(cardReady(sameGame, { kind: "newGame" }, null), true, "«nē, tā ir cita spēle» is the no");
    assert.equal(cardReady(only(view("reread")), null, null), false);
  });
});
