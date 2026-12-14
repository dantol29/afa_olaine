import assert from "node:assert/strict";
import { describe, test } from "node:test";

import { applyChanges, applyEffects } from "./answer-text";
import type { CardInput, ProposalCard } from "./cards";

const NAMES = { opponents: { 1: [{ id: 5, name: "Paraugciems" }] }, entries: {}, venues: [{ id: 3, name: "Stadions" }] };

const card = (kind: ProposalCard["kind"], input: CardInput, patch: Partial<ProposalCard> = {}): ProposalCard => ({
  key: "k", kind, title: "Jautājums", message: null, subject: null, proposalId: 1, version: "v", connections: ["LFF"], gameId: null,
  gameLabel: null, was: null, becomes: null, input, duplicates: [], notCreated: null, ...patch,
});

describe("the window before «Piemērot»", () => {
  test("a difference says was and becomes and that the value stays the sync's", () => {
    const differs = card("manual_differs", { type: "plain" }, { was: "2:0", becomes: "2:1" });
    assert.deepEqual(applyChanges(differs, null, null, NAMES), [{ label: "Vērtība", before: "2:0", after: "2:1" }]);
    assert.match(applyEffects(differs, null)[0], /kā ielādes/);
  });

  test("a difference about the whole protocol warns that every line is replaced", () => {
    for (const kind of ["manual_differs", "late_change", "sources_disagree"] as const) {
      const protocol = card(kind, { type: "plain" }, { key: `${kind}|game:1|protocol` });
      assert.match(applyEffects(protocol, null)[0], /protokolu aizstās/, kind);
    }
  });

  test("a disagreement says the value picked", () => {
    const disagree = card("sources_disagree", { type: "pick", members: [] }, { was: "12:00" });
    assert.deepEqual(applyChanges(disagree, null, "13:00", NAMES), [{ label: "Vērtība", before: "12:00", after: "13:00" }]);
  });

  test("a question says what the source gives, the answer by name and what follows", () => {
    const opponent = card("unknown_opponent", { type: "opponent", sportId: 1, championshipId: 2 }, { becomes: "FK Paraugs" });
    const draft = { kind: "opponent", opponentId: 5 } as const;
    assert.deepEqual(applyChanges(opponent, draft, null, NAMES).map((line) => [line.label, line.after]), [
      ["Avotā", "FK Paraugs"], ["Atbilde", "esošs pretinieks: Paraugciems"],
    ]);
    assert.match(applyEffects(opponent, draft)[0], /atpazīs/);
    const venue = card("no_venue", { type: "newGameVenue" });
    assert.equal(applyChanges(venue, { kind: "newGame", venueId: 3 }, null, NAMES)[0].after, "jauna spēle, vieta: Stadions");
  });

  test("a person is named, not numbered", () => {
    const who = card("unknown_person", { type: "person", staff: false, name: "Jānis", birthdate: null, candidates: [{ id: 7, name: "Jānis Paraugs", birthdate: null, marks: [] }], newStatus: "external" });
    assert.equal(applyChanges(who, { kind: "player", playerId: 7 }, null, NAMES).at(-1)!.after, "Jānis Paraugs");
  });
});
