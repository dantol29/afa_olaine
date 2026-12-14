import assert from "node:assert/strict";
import { describe, test } from "node:test";

import {
  BLACK, blackConnection, connection, nameAlias, orangeConnection, numberAlias, OPPONENT, ORANGE, OTHER_CHAMPIONSHIP, OTHER_OPPONENT,
  OTHER_VENUE, player, side, snapshot, VENUE,
} from "../../../../test/sync-builders";
import { matchSourcePlayer, matchSourceStaff, type CandidateRosterRow, type PlayerMatchContext } from "./people";
import { matchSide, sideContext } from "./sides";
import { matchVenue } from "./venues";

describe("matchSide", () => {
  const data = snapshot();
  const black = sideContext(blackConnection(), data);

  test("our entries by the numbers of our own connections: this one and another of the same championship", () => {
    assert.deepEqual(matchSide(side("whatever", BLACK.clubId), black), { kind: "entry", entryId: BLACK.entryId });
    // Black's list names Orange without its name: recognised by Orange's connection number.
    assert.deepEqual(matchSide(side("", ORANGE.clubId), black), { kind: "entry", entryId: ORANGE.entryId });
  });

  test("an entry by its name, a name variant or its number of this source type", () => {
    const withAliases = snapshot({ entries: [
      { id: BLACK.entryId, championshipId: 10, name: "AFA Parauga Black", aliases: [nameAlias("Parauga Black"), numberAlias("lff", "3333")] },
      { id: ORANGE.entryId, championshipId: 10, name: "AFA Parauga Orange", aliases: [numberAlias("viola", "4444")] },
    ] });
    const ctx = sideContext(blackConnection(), withAliases);
    assert.deepEqual(matchSide(side("black parauga"), ctx), { kind: "entry", entryId: BLACK.entryId });
    assert.deepEqual(matchSide(side("x", "3333"), ctx), { kind: "entry", entryId: BLACK.entryId });
    // A number of another source type means nothing here.
    assert.deepEqual(matchSide(side("x", "4444"), ctx), { kind: "unknown" });
  });

  test("an opponent by name or variant only; the opponent's club number is never used", () => {
    assert.deepEqual(matchSide(side(OPPONENT.name, "9999"), black), { kind: "opponent", opponentId: OPPONENT.id });
    assert.deepEqual(matchSide(side("Piemērs SK"), black), { kind: "opponent", opponentId: OTHER_OPPONENT.id });
    const numbered = snapshot({ opponents: [{ id: OPPONENT.id, sportId: 1, name: OPPONENT.name, aliases: [numberAlias("lff", OPPONENT.clubId)], logoPhotoId: null, logoUrl: null, logoManual: false }] });
    assert.deepEqual(matchSide(side("FK Izdomājums - 2", OPPONENT.clubId), sideContext(blackConnection(), numbered)), { kind: "unknown" });
  });

  test("one entry of the championship wins over an opponent of the sport with the same name (an opponent kept after «Tā ir mūsu komanda»)", () => {
    const kept = snapshot({ entries: [
      ...snapshot().entries.filter((entry) => entry.id !== ORANGE.entryId),
      { id: ORANGE.entryId, championshipId: 10, name: "AFA Parauga Orange", aliases: [nameAlias(OPPONENT.name)] },
    ] });
    assert.deepEqual(matchSide(side(OPPONENT.name), sideContext(blackConnection(), kept)), { kind: "entry", entryId: ORANGE.entryId });
    // The entry's own number agrees, or the side has none: still the entry.
    assert.deepEqual(matchSide(side(OPPONENT.name, ORANGE.clubId), sideContext(blackConnection(), kept)), { kind: "entry", entryId: ORANGE.entryId });
    // The side's number is not the entry's (Orange's connection gives it another club number): the name cannot decide
    // between the entry and the opponent, so the opponent's own club is not taken for ours.
    const withOrangeConnection = { ...kept, connections: [blackConnection(), orangeConnection()] };
    assert.deepEqual(matchSide(side(OPPONENT.name, OPPONENT.clubId), sideContext(blackConnection(), withOrangeConnection)), { kind: "unknown" });
    // The same without any opponent of the name: a number no one has, the name of an entry with another number — not ours.
    assert.deepEqual(matchSide(side(OPPONENT.name, "77777"), sideContext(blackConnection(), { ...withOrangeConnection, opponents: [] })), { kind: "unknown" });
    // Number → one entry, name → another (no opponent of that name): still the conflict question.
    const entriesOnly = { ...withOrangeConnection, opponents: [] };
    assert.deepEqual(matchSide(side(OPPONENT.name, BLACK.clubId), sideContext(blackConnection(), entriesOnly)), {
      kind: "conflict", byName: { kind: "entry", entryId: ORANGE.entryId }, byNumber: { kind: "entry", entryId: BLACK.entryId },
    });
    // Two opponents of one name are still a question.
    const twice = snapshot({ opponents: [...snapshot().opponents, { id: 99, sportId: 1, name: OPPONENT.name, aliases: [], logoPhotoId: null, logoUrl: null, logoManual: false }] });
    assert.deepEqual(matchSide(side(OPPONENT.name), sideContext(blackConnection(), twice)), { kind: "unknown" });
  });

  test("a name pointing at one record and a number at another is a conflict", () => {
    assert.deepEqual(matchSide(side(OPPONENT.name, ORANGE.clubId), black), {
      kind: "conflict", byName: { kind: "opponent", opponentId: OPPONENT.id }, byNumber: { kind: "entry", entryId: ORANGE.entryId },
    });
  });

  test("not found but our number or our entry name in another championship: looks like us", () => {
    const wider = snapshot({
      connections: [blackConnection(), connection({ sourceId: 301, entryId: 3, championshipId: OTHER_CHAMPIONSHIP, clubId: "1777" })],
      entries: [...snapshot().entries, { id: 3, championshipId: OTHER_CHAMPIONSHIP, name: "AFA Parauga U-15", aliases: [] }],
    });
    const ctx = sideContext(blackConnection(), wider);
    assert.deepEqual(matchSide(side("Kāds cits", "1777"), ctx), { kind: "looksLikeUs" });
    assert.deepEqual(matchSide(side("AFA Parauga U-15", "5555"), ctx), { kind: "looksLikeUs" });
  });

  test("the word «Olaine» says nothing: a team with it in the name is unknown", () => {
    assert.deepEqual(matchSide(side("Olaine United", "8888"), black), { kind: "unknown" });
    assert.deepEqual(matchSide(side("FK Olaine"), black), { kind: "unknown" });
  });
});

describe("matchVenue", () => {
  const { venues } = snapshot();
  test("by name or variant, whatever the case and word order", () => {
    assert.deepEqual(matchVenue("stadions parauga", venues), { kind: "venue", venueId: VENUE.id });
    assert.deepEqual(matchVenue("Parauga st.", venues), { kind: "venue", venueId: VENUE.id });
    assert.deepEqual(matchVenue("Demo  Halle", venues), { kind: "venue", venueId: OTHER_VENUE.id });
  });
  test("unknown text is a question; no text is «no venue»", () => {
    assert.deepEqual(matchVenue("Jauna halle", venues), { kind: "unknown" });
    assert.deepEqual(matchVenue(null, venues), { kind: "none" });
  });
});

describe("matchSourcePlayer", () => {
  const players = [
    player(1, "Pēteris Kalns", "2011-05-05", { externalIds: [{ sourceType: "lff", value: "77" }] }),
    player(2, "Pēteris Kalns", "2010-01-01"),
    player(3, "Rūdis Kalnbērziņš", "2011-02-02", { nameVariants: ["Rūds Kalnbērziņš"] }),
    player(4, "Roberts Liepa", "2011-03-03", { adminNote: "datums aptuvens" }),
  ];
  const ctx = (over: Partial<PlayerMatchContext> = {}): PlayerMatchContext => ({
    sourceType: "lff", players, candidatesRoster: [], rosterListed: new Set([1, 2, 3, 4]), takenIds: new Set(), ...over,
  });
  const roster = (...ids: number[]): CandidateRosterRow[] => ids.map((playerId) => ({ kind: "player", playerId }));

  test("the number in the source picks the player by itself", () => {
    const match = matchSourcePlayer({ name: "P. Kalns", personId: "77", birthDate: null }, ctx());
    assert.equal(match.playerId, 1);
    assert.equal(match.sign, "number");
  });

  test("name + exact date picks one of two namesakes", () => {
    assert.equal(matchSourcePlayer({ name: "Kalns Pēteris", personId: null, birthDate: "2010-01-01" }, ctx()).playerId, 2);
  });

  test("number and name + date pointing at two people: a question", () => {
    const match = matchSourcePlayer({ name: "Pēteris Kalns", personId: "77", birthDate: "2010-01-01" }, ctx());
    assert.equal(match.playerId, null);
    assert.deepEqual(match.candidates.map((candidate) => candidate.id).sort(), [1, 2]);
  });

  test("one name match in the roster: only when a page read whole lists him, the date agrees and is not approximate", () => {
    assert.equal(matchSourcePlayer({ name: "Rūds Kalnbērziņš", personId: null, birthDate: null }, ctx({ candidatesRoster: roster(3) })).playerId, 3);
    assert.equal(matchSourcePlayer({ name: "Rūdis Kalnbērziņš", personId: null, birthDate: null }, ctx({ candidatesRoster: roster(3), rosterListed: new Set() })).playerId, null);
    assert.equal(matchSourcePlayer({ name: "Rūdis Kalnbērziņš", personId: null, birthDate: "2011-09-09" }, ctx({ candidatesRoster: roster(3) })).playerId, null);
    assert.equal(matchSourcePlayer({ name: "Roberts Liepa", personId: null, birthDate: null }, ctx({ candidatesRoster: roster(4) })).playerId, null);
  });

  test("a roster player the page read whole does not list (typed in by hand): a question that suggests him", () => {
    const match = matchSourcePlayer({ name: "Rūdis Kalnbērziņš", personId: null, birthDate: null }, ctx({ candidatesRoster: roster(3), rosterListed: new Set([1]) }));
    assert.equal(match.playerId, null);
    assert.equal(match.sign, "question");
    assert.equal(match.suggestedId, 3);
  });

  test("an unlisted namesake in the roster still counts: with a listed one of the same name, a question", () => {
    const match = matchSourcePlayer({ name: "Pēteris Kalns", personId: null, birthDate: null }, ctx({ candidatesRoster: roster(1, 2), rosterListed: new Set([1]) }));
    assert.equal(match.playerId, null);
    assert.deepEqual(match.candidates.map((candidate) => candidate.id).sort(), [1, 2]);
  });

  test("the number picks the player whether or not a page lists him", () => {
    assert.equal(matchSourcePlayer({ name: "P. Kalns", personId: "77", birthDate: null }, ctx({ candidatesRoster: roster(1), rosterListed: new Set() })).playerId, 1);
  });

  test("a person already given to another row is a question", () => {
    assert.equal(matchSourcePlayer({ name: "Rūdis Kalnbērziņš", personId: null, birthDate: null }, ctx({ candidatesRoster: roster(3), takenIds: new Set([3]) })).playerId, null);
    assert.equal(matchSourcePlayer({ name: "Pēteris Kalns", personId: "77", birthDate: null }, ctx({ takenIds: new Set([1]) })).playerId, null);
  });

  test("a namesake read in this run and still unanswered is a second candidate: a question", () => {
    const pending: CandidateRosterRow = { kind: "pending", sourceId: 101, sequence: 4, name: "Rūdis Kalnbērziņš", birthDate: "2012-12-12" };
    const match = matchSourcePlayer({ name: "Rūdis Kalnbērziņš", personId: null, birthDate: null }, ctx({ candidatesRoster: [...roster(3), pending] }));
    assert.equal(match.playerId, null);
    assert.equal(match.pendingRosterRow, 4);
    assert.equal(match.suggestedId, null);
  });

  test("staff: the number, or one name or variant among all staff", () => {
    const staff = [
      { id: 8, name: "Ilze Treneris", nameVariants: ["I. Treneris"], externalIds: [{ sourceType: "lff", value: "5" }] },
      { id: 9, name: "Gints Palīgs", nameVariants: [], externalIds: [] },
      { id: 10, name: "Gints Palīgs", nameVariants: [], externalIds: [] },
    ];
    assert.equal(matchSourceStaff("Kāds", staff, "lff", "5").staffId, 8);
    assert.equal(matchSourceStaff("i. treneris", staff, "lff", null).staffId, 8);
    assert.equal(matchSourceStaff("Gints Palīgs", staff, "lff", null).staffId, null);
  });
});
