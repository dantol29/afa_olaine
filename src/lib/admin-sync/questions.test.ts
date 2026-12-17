import assert from "node:assert/strict";
import { describe, test } from "node:test";

import { buildCards, type CardLookups, QUESTION_KINDS } from "@/lib/admin-sync/cards";
import { type AnswerDraft } from "@/lib/admin-sync/drafts";
import { checkSections, newPeopleToMark, newPersonDraft, PERSON_NOTES, personNotes, QUESTION_TABS, questionCountsText, questionTabs, saveSummary, similarNote, tabOf } from "@/lib/admin-sync/questions";
import type { ProposalView } from "@/lib/sync/proposals/answer";
import type { ProposalCard } from "@/lib/admin-sync/cards";

// The question list of «Pārbaude»: tabs, the bulk tick of new people, the save window, where a person was read and the
// namesakes in «Vadība». Names are invented.

const lookups: CardLookups = {
  connectionNames: { 1: "LFF · Melnie", 2: "Viola · Melnie" },
  connectionInfo: { 1: { sportId: 1, championshipId: 1, enabled: true, type: "lff" }, 2: { sportId: 1, championshipId: 1, enabled: true, type: "viola" } },
  gameLabels: {}, venueNames: {}, personCandidates: {}, sidePlayers: {},
};

let nextId = 100;
function view(kind: ProposalView["kind"], over: Partial<ProposalView> = {}): ProposalView {
  const id = over.id ?? nextId++;
  return { id, sourceId: 1, gameId: null, kind, subjectKey: `key:${id}`, message: "", status: "open", before: null, after: {}, version: `v${id}`, entryId: over.sourceId ?? 1, ...over };
}
const rosterPerson = (id: number, name: string, birthDate: string | null, sourceId = 1) =>
  view("unknown_person", { id, sourceId, subjectKey: `who:entry:${sourceId}|${id}`, after: { content: { name, birthDate, position: null }, candidates: [] } });
const lineupPerson = (id: number, name: string) => view("unknown_person", {
  id, sourceId: 2, subjectKey: `who:game:5|lineup|main|home|x${id}|0`,
  after: { content: { rowKind: "lineup", name, side: "home" }, deferred: { rowKind: "lineup", row: { name } } },
});
const coach = (id: number, name: string) => view("unknown_person", {
  id, subjectKey: `who:game:5|staff|main|home|x${id}|0`,
  after: { content: { rowKind: "staff", name, side: "home" }, deferred: { rowKind: "staff", row: { name } } },
});

const cardsOf = (views: ProposalView[], extra: Partial<CardLookups> = {}) => buildCards(views, QUESTION_KINDS, { ...lookups, ...extra });
const none = () => null;
const markedIds = (marks: ReturnType<typeof newPeopleToMark>) => marks.map((mark) => mark.card.proposalId).sort((a, b) => a - b);

describe("tabs", () => {
  test("every kind of question has a tab, and the tabs' numbers add up to the questions", () => {
    for (const kind of QUESTION_KINDS) assert.ok(QUESTION_TABS.some((tab) => tab.key === tabOf(kind)), kind);
    const cards = cardsOf([view("unknown_venue"), view("unknown_opponent"), view("looks_like_us"), rosterPerson(1, "Ansis Priedītis", "2011-01-02"), view("same_time")]);
    assert.deepEqual(questionTabs(cards).map((tab) => [tab.key, tab.count]), [["pretinieki", 2], ["vietas", 1], ["cilveki", 1], ["speles", 1]]);
  });
});

describe("where a person was read, and «Vadība»", () => {
  test("a roster row names the source's list of players, a protocol row its protocol", () => {
    const [roster, protocol] = cardsOf([rosterPerson(1, "Ansis Priedītis", "2011-01-02"), lineupPerson(2, "Juris Kļaviņš")]);
    assert.equal(roster.origin, "No LFF komandas spēlētāju saraksta");
    assert.equal(protocol.origin, "No Viola spēles protokola");
    assert.deepEqual(roster.inStaff, []);
  });

  test("a namesake in «Vadība» is told with the role and a differing birth date; a staff question may choose them", () => {
    const [player, trainer] = cardsOf([rosterPerson(1, "Ansis Priedītis", "2011-01-02"), coach(2, "Anna Liepa")], {
      staffNamesakes: {
        1: [{ id: 7, name: "Ansis Priedītis", birthdate: "1985-04-03", roles: ["Treneris (U15)"] }],
        2: [{ id: 8, name: "Anna Liepa", birthdate: null, roles: [] }],
      },
    });
    assert.deepEqual(player.inStaff, ["Vadībā jau ir: Ansis Priedītis — Treneris (U15) (cits dzimšanas datums: 03.04.1985.)"]);
    assert.ok(player.input.type === "person");
    assert.deepEqual(player.input.candidates, [], "information only: the player question has no candidate");
    assert.deepEqual(trainer.inStaff, ["Vadībā jau ir: Anna Liepa — amats nav norādīts"]);
    assert.ok(trainer.input.type === "person");
    assert.deepEqual(trainer.input.candidates.map((candidate) => candidate.id), [8]);
  });
});

describe("«Atzīmēt visus kā jaunus»", () => {
  test("ticks people without similar records; never those with candidates, nor a player without a date", () => {
    const cards = cardsOf(
      [rosterPerson(1, "Ansis Priedītis", "2011-01-02"), rosterPerson(2, "Juris Kļaviņš", "2011-05-06"), lineupPerson(3, "Pauls Egle"), coach(4, "Anna Liepa")],
      { personCandidates: { 2: [{ id: 9, name: "Juris Kļaviņš", birthdate: "2010-01-01", marks: [] }] } },
    );
    const marks = newPeopleToMark(cards, none);
    assert.deepEqual(markedIds(marks), [1, 4]);
    assert.deepEqual(marks.find((mark) => mark.card.proposalId === 1)!.draft, { kind: "newPlayer", name: "Ansis Priedītis", birthdate: "02.01.2011.", status: "active", approximateDate: false });
    assert.deepEqual(marks.find((mark) => mark.card.proposalId === 4)!.draft, { kind: "newStaff", name: "Anna Liepa", status: "external" });
    assert.equal(personNotes(cards, none).get(3), PERSON_NOTES.noDate);
  });

  test("one name is ticked once: the dated row wins, namesakes with different dates are two people", () => {
    const cards = cardsOf([
      lineupPerson(1, "Ansis Priedītis"), rosterPerson(2, "Priedītis Ansis", "2011-01-02"), rosterPerson(3, "Ansis Priedītis", "2011-01-02", 2),
      rosterPerson(4, "Juris Kļaviņš", "2011-05-06"), rosterPerson(5, "Juris Kļaviņš", "2012-05-06"),
      coach(6, "Anna Liepa"), coach(7, "Anna Liepa"),
    ]);
    const marks = newPeopleToMark(cards, none);
    assert.deepEqual(markedIds(marks), [2, 4, 5, 6]);
    const drafts = new Map<number, AnswerDraft>(marks.map((mark) => [mark.card.proposalId, mark.draft]));
    const draftOf = (card: { proposalId: number }) => drafts.get(card.proposalId) ?? null;
    assert.deepEqual(newPeopleToMark(cards, draftOf), [], "pressing again adds nothing");
    const notes = personNotes(cards, draftOf);
    // A roster and a protocol of one connection, and a coach in two protocols, are one card each (same-person.ts).
    assert.deepEqual(cards.map((card) => card.proposalId), [2, 3, 4, 5, 6]);
    assert.equal(notes.get(3), PERSON_NOTES.markedElsewhere, "the same name of another connection");
    assert.equal(notes.get(4), undefined);
    const third = cards.find((card) => card.proposalId === 3)!;
    assert.ok(third.input.type === "person");
    drafts.set(3, newPersonDraft(third.input));
    assert.equal(personNotes(cards, draftOf).get(2), PERSON_NOTES.markedTwice);
  });
});

describe("the save window", () => {
  test("lists who is created, then the other answers; unfinished ones are left out and counted", () => {
    const cards = cardsOf([
      rosterPerson(1, "Ansis Priedītis", "2011-01-02"), lineupPerson(2, "Pauls Egle"),
      view("unknown_venue", { id: 3, after: { name: "Parka laukums" } }), view("unknown_opponent", { id: 4, after: { name: "FK Kalns" } }),
    ], { staffNamesakes: { 1: [{ id: 7, name: "Ansis Priedītis", birthdate: null, roles: ["Treneris"] }] } });
    const [player, noDate] = cards;
    assert.ok(player.input.type === "person" && noDate.input.type === "person");
    const drafts: Record<number, AnswerDraft> = { 1: newPersonDraft(player.input), 2: newPersonDraft(noDate.input), 3: { kind: "venue", venueId: 5 } };
    const summary = saveSummary(cards, (card) => drafts[card.proposalId] ?? null, { opponents: {}, entries: {}, venues: [{ id: 5, name: "Centra stadions" }] });
    assert.deepEqual(summary.items.map((item) => item.proposalId), [1, 3]);
    assert.deepEqual(summary.unfinished, [2]);
    assert.deepEqual(summary.created.map((line) => line.text), ["spēlētājs: Ansis Priedītis, dz. 02.01.2011., aktīvs — Vadībā jau ir: Ansis Priedītis — Treneris (№ 1)"]);
    assert.deepEqual(summary.other.map((line) => line.text), ["Parka laukums → esoša vieta: Centra stadions (№ 3)"]);
  });
});

test("the count by kind before a save, in the order of the tabs", () => {
  assert.equal(questionCountsText(["unknown_person", "unknown_venue", "unknown_opponent", "unknown_person"]), "1 pretinieks · 1 vieta · 2 cilvēki");
  assert.equal(questionCountsText(Array(21).fill("unknown_person")), "21 cilvēks");
  assert.equal(questionCountsText(Array(11).fill("unknown_person")), "11 cilvēki");
  assert.equal(questionCountsText([]), "");
});

describe("the order of «Pārbaude»", () => {
  test("open questions lead; without them the connections do; statistics are last", () => {
    assert.deepEqual(checkSections(3), ["jautajumi", "pieslegumi", "ielade", "statistika"]);
    assert.deepEqual(checkSections(0), ["pieslegumi", "jautajumi", "ielade", "statistika"]);
  });
});

test("a name one letter from a player's is not marked as new, and its row says whom to compare with", () => {
  const players = [{ id: 7, name: "Ansis Priedītis", birthdate: "2011-01-02" }];
  const cards = cardsOf([rosterPerson(1, "Anss Priedītis", "2011-01-02"), rosterPerson(2, "Juris Kļaviņš", "2010-05-05")]);
  assert.deepEqual(markedIds(newPeopleToMark(cards, none, players)), [2]);
  assert.deepEqual([...personNotes(cards, none, players)], [[1, similarNote(players)]]);
});

test("«Atzīmēt visus kā jaunus» leaves out a player whose name «Vadība» has", () => {
  const card = { proposalId: 1, inStaff: ["Vadībā jau ir: Jānis Paraugs"], input: { type: "person", staff: false, name: "Jānis Paraugs", birthdate: "2000-01-01", candidates: [], newStatus: "active" } } as unknown as ProposalCard;
  assert.equal(newPeopleToMark([card], () => null).length, 0);
  assert.equal(newPeopleToMark([{ ...card, inStaff: [] }], () => null).length, 1);
});
