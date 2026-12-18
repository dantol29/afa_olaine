import assert from "node:assert/strict";
import { describe, test } from "node:test";

import { whoEntryKey } from "@/lib/sync/keys";
import type { ProposalView } from "@/lib/sync/proposals/answer";
import { PROPOSAL_KINDS, type ProposalKind } from "@/lib/sync/types";
import {
  buildCards, canApply, cardReady, type CardLookups, draftReady, fieldOf, KIND_TITLES, noteOf, protocolSummary, QUESTION_KINDS, SUGGESTION_KINDS, valueText,
} from "./cards";

// Which inputs each kind of question gets, how duplicates and disagreements are grouped, when an answer is complete.
// Invented names only.

const lookups: CardLookups = {
  connectionNames: { 1: "LFF · Black", 2: "LFF · Orange" },
  connectionInfo: { 1: { sportId: 10, championshipId: 20, enabled: true }, 2: { sportId: 10, championshipId: 20, enabled: true }, 3: { sportId: 10, championshipId: 20, enabled: false } },
  connectionContext: { 1: "U15 · U-15 Meistarības B grupa · 2025" },
  gamePages: { 5: [{ sourceId: 1, type: "lff", url: "https://lff.lv/speles/black-orange-1/" }] },
  gameLabels: { 5: "2026-06-06 11:00, Black – Orange", 6: "2026-06-07 12:00, Black – Svešie" },
  venueNames: { 3: "Olaines laukums" },
  personCandidates: { 40: [{ id: 9, name: "Pēteris Kalniņš", birthdate: "2012-03-05", marks: ["datums aptuvens"] }] },
  sidePlayers: { 5: { home: [{ id: 1, name: "Ēriks Liepa" }], away: null } },
};

let nextId = 1;
const view = (kind: ProposalKind, patch: Partial<ProposalView> = {}): ProposalView => ({
  id: nextId++, sourceId: 1, gameId: null, kind, subjectKey: `${kind}-key`, message: "teksts", status: "open", before: null, after: null, version: `v${nextId}`, entryId: 1, ...patch,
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
      [view("same_time", { before: { identical: true }, after: observations }), "oneGame"],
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

  test("a new person starts «aktīvs» only for a name from our entry's roster; protocol and staff names stay «nav no kluba»", () => {
    const statusOf = (subjectKey: string, content: Record<string, unknown>) => {
      const card = only(view("unknown_person", { subjectKey, after: { content, candidates: [] } }));
      assert.ok(card.input.type === "person");
      return card.input.newStatus;
    };
    assert.equal(statusOf(whoEntryKey(5, { personId: "77", name: "Jānis Izdomātais", birthDate: null, sequence: 0 }), { name: "Jānis Izdomātais" }), "active");
    assert.equal(statusOf("who:game:5|abc|0", { rowKind: "lineup", name: "Jānis Izdomātais" }), "external");
    assert.equal(statusOf("who:game:5|staff|abc|0", { rowKind: "staff", name: "Anna Ozola" }), "external");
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
      "LFF · Black: 06.06.2026 11:00, Black – Orange, Olaines laukums", "LFF · Orange: 06.06.2026 11:00, Black – Orange, Cits laukums",
    ]);
  });
});

describe("texts of a difference", () => {
  test("a new game without a time or a venue has nothing standing for them", () => {
    const card = only(view("no_time", { after: { observations: [{ sourceId: 1, date: "2026-12-27", time: null, home: "Black", away: "Svešie", venueId: null, venueText: "" }] } }));
    assert.equal(card.becomes, "27.12.2026, Black – Svešie");
  });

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

describe("what a card is about", () => {
  const subject = (proposal: ProposalView) => only(proposal).subject;
  const personAfter = (content: Record<string, unknown>, row?: Record<string, unknown>) => ({ content, deferred: row ? { rowKind: content.rowKind, row } : null, candidates: [] });

  test("an unknown player of a roster: name, birth date and position as the source gives them", () => {
    assert.deepEqual(subject(view("unknown_person", { after: { content: { name: "Jānis Izdomātais", birthDate: "2012-03-05", position: "Aizsargs" }, candidates: [] } })), {
      name: "Jānis Izdomātais", facts: ["dzimšanas datums: 05.03.2012.", "pozīcija: Aizsargs"],
    });
    assert.deepEqual(subject(view("unknown_person", { after: { content: { name: "Jānis Izdomātais", birthDate: null, position: null }, candidates: [] } }))?.facts,
      ["dzimšanas datuma avotā nav", "pozīcijas avotā nav"]);
  });

  test("an unknown person of a protocol: what the row says about him", () => {
    assert.deepEqual(subject(view("unknown_person", { after: personAfter({ rowKind: "lineup", name: "Pēteris Paraugs", side: "home" }, { number: 1, isGoalkeeper: true, isCaptain: false }) })), {
      name: "Pēteris Paraugs", facts: ["protokola sastāvs", "mājinieku pusē", "numurs 1", "vārtsargs", "dzimšanas datuma protokolā nav"],
    });
    assert.deepEqual(subject(view("unknown_person", { after: personAfter({ rowKind: "staff", name: "Anna Izdomātā", side: "away" }, { roleText: "Ārste" }) }))?.facts,
      ["komandas vadība: Ārste", "viesu pusē", "dzimšanas datuma protokolā nav"]);
    assert.deepEqual(subject(view("side_unknown", { gameId: 5, after: personAfter({ rowKind: "event", kind: "goal", name: "Pēteris Paraugs", side: null, minute: 45, addedMinutes: 2, role: "main" }) })), {
      name: "Pēteris Paraugs", facts: ["protokola notikums: Vārti", "45+2. minūtē", "dzimšanas datuma protokolā nav"],
    });
  });

  test("a missing player, a changed field and a new logo are named", () => {
    const named: CardLookups = { ...lookups, playerNames: { 7: "Kārlis Paraugs" }, rosterRowNames: { 12: "Mārtiņš Paraugs" } };
    const of = (proposal: ProposalView) => buildCards([proposal], PROPOSAL_KINDS, named)[0].subject;
    assert.deepEqual(of(view("roster_missing", { before: { rowId: 3, playerId: 7 } })), { name: "Kārlis Paraugs", facts: [] });
    assert.deepEqual(of(view("manual_differs", { subjectKey: "entryroster:12|number", before: 4, after: 9 })), { name: "Mārtiņš Paraugs", facts: ["pieteikuma saraksts: numurs"] });
    assert.deepEqual(of(view("late_change", { subjectKey: "game:5|startTime" })), { name: null, facts: ["lauks: laiks"] });
    assert.deepEqual(of(view("logo_manual", { subjectKey: "opponent:football|lff|Izdomātā komanda" })), { name: "Izdomātā komanda", facts: ["pretinieks"] });
  });

  test("the stored message is shown only where it says more than the title", () => {
    assert.equal(noteOf("unknown_person", "Kas tas ir?"), null);
    assert.equal(noteOf("same_time", "Divas spēles vienā laikā: divas vai viena?"), "Divas spēles vienā laikā: divas vai viena?");
    assert.equal(only(view("unknown_venue", { after: { name: "Laukums" } })).message, null);
  });
});

test("every kind of card says what it is about: a subject, a value from the source, a game or the choices", () => {
  const observations = { observations: [{ sourceId: 1, date: "2026-06-06", time: null, home: "Black", away: "Svešie", venueId: 3, venueText: "x" }] };
  const person = { content: { rowKind: "event", kind: "goal", name: "Jānis Izdomātais" }, deferred: null, candidates: [] };
  const game = { gameId: 5 };
  const samples: Record<ProposalKind, Partial<ProposalView>> = {
    manual_differs: { ...game, subjectKey: "game:5|startTime", before: "13:00", after: "11:00" },
    late_change: { ...game, subjectKey: "game:5|round", before: 1, after: 2 },
    sources_disagree: { ...game, subjectKey: "game:5|date", before: "2026-06-06", after: { value: "2026-06-07" } },
    protocol_changed: { ...game, subjectKey: "game:5|protocol" },
    game_missing: game,
    reread: game,
    logo_manual: { subjectKey: "opponent:football|lff|Izdomātā komanda", after: "https://lff.lv/x.png" },
    unknown_opponent: { after: { name: "Svešie" } },
    looks_like_us: { after: { name: "Black U15" } },
    id_conflict: { before: { byNumber: { kind: "entry", entryId: 8 } }, after: { name: "Svešie" } },
    unknown_venue: { after: { name: "Laukums" } },
    our_team_unknown: { after: { teams: [{ name: "AFA Olaine", externalId: "77" }] } },
    unknown_person: { after: person },
    side_unknown: { ...game, after: person },
    roster_missing: { before: { rowId: 3, playerId: 7 } },
    same_game: { before: { candidates: [game] }, after: observations },
    no_time: { after: observations },
    no_venue: { after: observations },
    new_game_variant: { after: observations },
    same_time: { after: observations },
  };
  for (const kind of PROPOSAL_KINDS) {
    const card = only(view(kind, samples[kind]));
    const about = card.subject?.name || card.becomes || card.gameLabel || (card.input.type === "team" && card.input.teams[0]?.name);
    assert.ok(about, kind);
  }
});

describe("replacing a protocol", () => {
  const goal = (playerId: number) => ({
    kind: "goal", side: "home", playerId, playerName: null, secondPlayerId: null, secondPlayerName: null, minute: 5, addedMinutes: null, second: null, sequence: 1,
  });
  const rows = (playerId: number) => ({ events: [goal(playerId)], lineups: [], staff: [], referees: [] });
  const named: CardLookups = { ...lookups, playerNames: { 1: "Jānis Ozols", 2: "Pēteris Kalniņš", 3: "Toms Liepa" } };

  test("a changed protocol and a disagreement about one carry the difference of each protocol offered", () => {
    const before = { version: 4, rows: rows(1) };
    const changed = view("protocol_changed", { subjectKey: "game:5|protocol", before, after: { rows: rows(2), deferred: [] } });
    const [card] = buildCards([changed], SUGGESTION_KINDS, named);
    assert.deepEqual(card.protocol?.members.map((member) => [member.proposalId, member.connection, member.diff.changes.map((change) => change.becomes)]),
      [[changed.id, "LFF · Black", ["Pēteris Kalniņš"]]]);

    const values = [2, 3].map((playerId, index) => view("sources_disagree", {
      sourceId: index + 1, subjectKey: "game:6|protocol", before, after: { value: { rows: rows(playerId), deferred: [], questions: [] }, values: [] },
    }));
    const [pick] = buildCards(values, SUGGESTION_KINDS, named);
    assert.deepEqual(pick.protocol?.members.map((member) => [member.proposalId, member.connection, member.diff.changes.map((change) => change.becomes)]),
      [[values[0].id, "LFF · Black", ["Pēteris Kalniņš"]], [values[1].id, "LFF · Orange", ["Toms Liepa"]]]);
  });

  test("other differences carry no protocol", () => {
    assert.equal(only(view("sources_disagree", { subjectKey: "game:5|date", after: { value: "2026-06-07" } })).protocol, undefined);
    assert.equal(only(view("late_change", { subjectKey: "game:5|round", before: 1, after: 2 })).protocol, undefined);
  });

  test("when the source last saw it is the latest of the card's proposals and leaves the version alone", () => {
    const first = view("unknown_venue", { sourceId: 1, subjectKey: "venue:x", after: { name: "Laukums" } });
    const second = view("unknown_venue", { sourceId: 2, subjectKey: "venue:x", after: { name: "Laukums" } });
    const at = (times: Record<number, number>) => buildCards([first, second], QUESTION_KINDS, { ...lookups, lastSeenAt: times })[0];
    const early = at({ [first.id]: Date.UTC(2026, 5, 1, 9, 0), [second.id]: Date.UTC(2026, 5, 2, 3, 15) });
    const late = at({ [first.id]: Date.UTC(2026, 5, 3, 9, 0) });
    assert.match(early.seen ?? "", /02\.06\.2026.*06:15/);
    assert.match(late.seen ?? "", /03\.06\.2026/);
    assert.equal(early.version, late.version);
    assert.equal(only(first).seen, undefined);
  });
});

describe("questions that need all their answers", () => {
  const observation = (venueId: number | null) => ({ observations: [{ sourceId: 1, date: "2026-06-06", time: null, home: "Black", away: "Svešie", venueId, venueText: null }] });

  test("a new game without a time asks for the venue too when there is none", () => {
    const bare = only(view("no_time", { after: observation(null) }));
    assert.deepEqual(bare.input, { type: "time", needsVenue: true });
    assert.equal(cardReady(bare, { kind: "newGame", time: "10:00" }, null), false);
    assert.equal(cardReady(bare, { kind: "newGame", venueId: 3 }, null), false);
    assert.equal(cardReady(bare, { kind: "newGame", time: "10:00", venueId: 3 }, null), true);
    assert.deepEqual(only(view("no_time", { after: observation(3) })).input, { type: "time", needsVenue: false });
  });

  test("a game gone from two connections is two cards, each naming the connection whose link it removes", () => {
    const cards = buildCards([
      view("game_missing", { gameId: 5, sourceId: 1, subjectKey: "game:5|missing" }),
      view("game_missing", { gameId: 5, sourceId: 2, subjectKey: "game:5|missing" }),
    ], SUGGESTION_KINDS, lookups);
    assert.deepEqual(cards.map((card) => [card.connections, card.input, card.duplicates]), [
      [["LFF · Black"], { type: "missing", connection: "LFF · Black" }, []],
      [["LFF · Orange"], { type: "missing", connection: "LFF · Orange" }, []],
    ]);
    assert.equal(new Set(cards.map((card) => card.key)).size, 2);
  });

  test("«which side?» of an own goal offers the players of the side that did not get the goal", () => {
    const after = (kind: string) => ({ content: { rowKind: "event", kind, name: "Ēriks Liepa", side: null }, deferred: null });
    const home = [{ id: 1, name: "Ēriks Liepa" }];
    assert.deepEqual(only(view("side_unknown", { gameId: 5, after: after("own_goal") })).input, { type: "side", home: null, away: home, ownGoal: true });
    assert.deepEqual(only(view("side_unknown", { gameId: 5, after: after("goal") })).input, { type: "side", home, away: null });
  });
});

test("a person's row of a game names the side's team and links the asking connection's page of the game", () => {
  const person = view("unknown_person", { gameId: 5, after: { content: { rowKind: "event", name: "Pēteris Kalniņš", side: "away" }, deferred: null, candidates: [] } });
  const [card] = buildCards([person], ["unknown_person"], {
    ...lookups,
    gameSides: { 5: { home: "Pretinieks", away: "AFA Olaine-2" } },
    gamePages: { 5: [{ sourceId: person.sourceId + 1, type: "lff", url: "https://example.test/other" }, { sourceId: person.sourceId, type: "lff", url: "https://example.test/ours" }] },
  });
  assert.equal(card.sourcePage?.url, "https://example.test/ours");
  assert.ok(card.subject?.facts.includes("viesu pusē (AFA Olaine-2)"));
});

test("a protocol row of an own goal names the team of the player, not the team that got the goal", () => {
  const own = (role: string) => view("unknown_person", { gameId: 5, after: { content: { rowKind: "event", kind: "own_goal", role, name: "Deivs Paraugs", side: "home", minute: 13 }, deferred: null, candidates: [] } });
  const sides = { ...lookups, gameSides: { 5: { home: "Pretinieks", away: "AFA Olaine-2" } } };
  const [author] = buildCards([own("main")], ["unknown_person"], sides);
  assert.ok(author.subject?.facts.includes("viesu pusē (AFA Olaine-2)"));
  assert.ok(author.subject?.facts.includes("vārti ieskaitīti: Pretinieks"));
  assert.ok(!author.subject?.facts.some((fact) => fact.includes("mājinieku")));
  const [second] = buildCards([own("second")], ["unknown_person"], sides);
  assert.ok(second.subject?.facts.includes("mājinieku pusē (Pretinieks)"));
});

test("one person's card lists the games by date, with what each protocol says and its page", () => {
  const row = (gameId: number, content: Record<string, unknown>) => view("unknown_person", {
    gameId, subjectKey: `who:game:${gameId}|${content.rowKind}`, after: { content: { name: "Jānis Paraugs", side: "away", ...content }, deferred: null, candidates: [] },
  });
  const [card] = buildCards([row(6, { rowKind: "lineup", number: 6 }), row(5, { rowKind: "event", kind: "yellow", minute: 80 })], ["unknown_person"], {
    ...lookups, gamePages: { 5: [{ sourceId: 1, type: "lff", url: "https://example.test/5" }] },
  });
  const games = card.samePerson?.appearances ?? [];
  assert.deepEqual(games.map((game) => game.gameId), [5, 6]);
  assert.equal(games[0].page?.url, "https://example.test/5");
  assert.equal(games[1].facts, "protokola sastāvs · numurs 6");
});

test("a name from the list of players links the team's page of the source", () => {
  const person = view("unknown_person", { subjectKey: "who:entry:8|x", after: { content: { name: "Jānis Paraugs" }, candidates: [] } });
  const [card] = buildCards([person], ["unknown_person"], { ...lookups, connectionInfo: { 1: { sportId: 10, championshipId: 20, type: "lff", teamUrl: "https://example.test/team" } } });
  assert.equal(card.sourcePage?.url, "https://example.test/team");
});

describe("every card says which competition it is from and where to check it on the source", () => {
  const withType: CardLookups = { ...lookups, connectionInfo: { ...lookups.connectionInfo, 1: { ...lookups.connectionInfo[1], type: "lff" } } };
  const pageOf = (proposal: ProposalView) => buildCards([proposal], PROPOSAL_KINDS, withType)[0].sourcePage;
  const observation = { sourceId: 1, date: "2026-06-06", time: "16:00", home: "Black", away: "Svešie", venueId: null, venueText: null, protocolUrl: "https://lff.lv/speles/black-svesie-2/" };

  test("the competition of the asking connection is on every card", () => {
    for (const kind of ["no_venue", "unknown_opponent", "manual_differs", "roster_missing"] as const) assert.equal(only(view(kind)).context, "U15 · U-15 Meistarības B grupa · 2025", kind);
    assert.equal(buildCards([view("no_venue", { sourceId: 2 })], PROPOSAL_KINDS, lookups)[0].context, undefined, "a connection with no known entry says nothing");
  });

  test("a card about a stored game links its page on the source", () => {
    assert.deepEqual(only(view("game_missing", { gameId: 5 })).sourcePage, { url: "https://lff.lv/speles/black-orange-1/", label: "LFF" });
  });

  test("a game that does not exist yet links the page its own row carried", () => {
    assert.deepEqual(pageOf(view("no_venue", { after: { observations: [observation] } })), { url: "https://lff.lv/speles/black-svesie-2/", label: "LFF" });
  });

  test("a name waiting for an answer links the page of one of the games that wait for it", () => {
    assert.equal(pageOf(view("unknown_opponent", { after: { name: "Svešie" }, before: { games: [observation] } }))?.url, "https://lff.lv/speles/black-svesie-2/");
  });

  test("a card shared by two connections names both competitions and labels a page by the connection that gave it", () => {
    const shared: CardLookups = {
      ...withType, connectionContext: { 1: "U15 · A grupa · 2025", 2: "U17 · B grupa · 2025" },
      connectionInfo: { ...withType.connectionInfo, 2: { ...withType.connectionInfo[2], type: "viola" } },
    };
    const first = view("unknown_opponent", { subjectKey: "opponent:shared", after: { name: "Svešie" }, before: { games: [{ ...observation, protocolUrl: undefined }] } });
    const second = view("unknown_opponent", { sourceId: 2, subjectKey: "opponent:shared", after: { name: "Svešie" }, before: { games: [observation] } });
    const [card] = buildCards([first, second], PROPOSAL_KINDS, shared);
    assert.equal(card.context, "U15 · A grupa · 2025 / U17 · B grupa · 2025");
    assert.deepEqual(card.sourcePage, { url: "https://lff.lv/speles/black-svesie-2/", label: "Viola" });
  });

  test("an address that is not a web page is never linked", () => {
    assert.equal(pageOf(view("no_venue", { after: { observations: [{ ...observation, protocolUrl: "javascript:alert(1)" }] } })), undefined);
  });

  test("no page is made up when the source gave none", () => {
    assert.equal(pageOf(view("no_venue", { after: { observations: [{ ...observation, protocolUrl: undefined }] } })), undefined);
    assert.equal(only(view("roster_missing")).sourcePage, undefined);
  });
});
