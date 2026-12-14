import assert from "node:assert/strict";
import { describe, test } from "node:test";

import {
  BLACK, blackSide, connection, hoursAfter, knownGame, observed, OPPONENT, ORANGE, orangeSide, permutations, player, protocol,
  readOk, rosterRow, side, snapshot, VENUE,
} from "../../../test/sync-builders";
import { planRun } from "./plan";
import type { ConnectionRead, EntryRosterState, GameField as KnownGameField, ObservedGame, ObservedRosterRow, RunPlan, SyncSnapshot } from "./types";

const IN_WINDOW = hoursAfter("2026-05-02", "10:00", 3);

const ID_KEYS = new Set(["sourceId", "actorSourceId", "sourceIds", "aliveIn"]);

/**
 * The plan without connection ids, so plans made with the two connections' ids swapped can be compared. Lists sorted
 * by source id (proposals, sweep) then come in another order, so every list is compared as a set.
 */
function shape(plan: RunPlan): unknown {
  const strip = (value: unknown): unknown => {
    if (Array.isArray(value)) return value.map(strip).sort((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b)));
    if (value !== null && typeof value === "object") {
      return Object.fromEntries(Object.entries(value).filter(([key]) => !ID_KEYS.has(key)).map(([key, inner]) => [key, strip(inner)]));
    }
    return value;
  };
  return strip(JSON.parse(JSON.stringify(plan)));
}

// ---------------------------------------------------------------------------
// A shared game of Black and Orange: Black's roster holds a namesake read in this run.

const KNOWN = player(1, "Pēteris Kalns", "2011-05-05");
const lineupRow = { side: "home" as const, sequence: 0, number: 7, person: { name: "Pēteris Kalns", personId: null }, isStarter: true, isCaptain: false, isGoalkeeper: false };
const sharedProtocol = protocol({ lineups: [lineupRow] });

/** The world with Black and Orange on the given source ids (swapped to check that the ids do not matter). */
function world(ids: { black: number; orange: number }) {
  const data = snapshot({
    connections: [
      connection({ sourceId: ids.black, entryId: BLACK.entryId, clubId: BLACK.clubId }),
      connection({ sourceId: ids.orange, entryId: ORANGE.entryId, clubId: ORANGE.clubId }),
    ],
    players: [KNOWN],
    entryRosters: new Map<number, EntryRosterState[]>([[BLACK.entryId, [{ id: 900, playerId: 1, number: null, position: null, hasLeft: false, manualFields: [], lastAuditId: 3 }]]]),
  });
  const game = (sourceId: number): ObservedGame => observed({ sourceId, home: blackSide(), away: orangeSide(), score: { home: 0, away: 0 }, protocol: { kind: "read", protocol: sharedProtocol } });
  const reads = (rosterRows: ObservedRosterRow[]): ConnectionRead[] => [
    readOk(ids.black, [game(ids.black)], { roster: { complete: true, rows: rosterRows } }),
    readOk(ids.orange, [game(ids.orange)]),
  ];
  return { data, reads };
}

function lineupOutcome(plan: RunPlan) {
  const [decision] = plan.games;
  const replace = decision.writes.find((write) => write.kind === "replaceProtocol");
  const question = decision.proposals.find((draft) => draft.kind === "unknown_person" && draft.newGameKey?.kind === "who");
  const after = question?.after as { candidates: { id: number }[]; pending: unknown[] } | undefined;
  return {
    stored: replace && replace.kind === "replaceProtocol" ? replace.protocol.lineups.map((row) => row.playerId) : [],
    candidates: after ? after.candidates.length + after.pending.length : 0,
  };
}

describe("planRun: namesakes in one run", () => {
  const namesakeRoster = [rosterRow(0, "Pēteris Kalns", "2011-05-05"), rosterRow(1, "Pēteris Kalns", "2010-01-01")];

  test("a new namesake on the roster page makes the protocol row a question with two candidates, in every order and with ids swapped", () => {
    for (const ids of [{ black: 101, orange: 102 }, { black: 102, orange: 101 }]) {
      const { data, reads } = world(ids);
      for (const rows of permutations(namesakeRoster)) {
        for (const order of permutations(reads(rows))) {
          assert.deepEqual(lineupOutcome(planRun(order, data, IN_WINDOW)), { stored: [], candidates: 2 }, JSON.stringify({ ids, order: order.map((read) => read.sourceId) }));
        }
      }
    }
  });

  test("without the namesake, the whole roster read by Black picks the player in Orange's protocol, in every order", () => {
    for (const ids of [{ black: 101, orange: 102 }, { black: 102, orange: 101 }]) {
      const { data, reads } = world(ids);
      for (const order of permutations(reads([rosterRow(0, "Pēteris Kalns", "2011-05-05")]))) {
        assert.deepEqual(lineupOutcome(planRun(order, data, IN_WINDOW)), { stored: [1], candidates: 0 });
      }
    }
  });

  // The stored roster row of «Pēteris Kalns» stands for one the admin typed in: only the page can vouch for him.
  test("a whole roster page that lists nobody or only someone else: the protocol row is a question, not the stored player", () => {
    const { data, reads } = world({ black: 101, orange: 102 });
    for (const rows of [[], [rosterRow(0, "Cits Cilvēks", "2011-08-08")]]) {
      assert.deepEqual(lineupOutcome(planRun(reads(rows), data, IN_WINDOW)), { stored: [], candidates: 1 }, JSON.stringify(rows));
    }
  });

  test("a roster page read only partly vouches for nobody, even when it lists the player", () => {
    const { data, reads } = world({ black: 101, orange: 102 });
    const [black, orange] = reads([rosterRow(0, "Pēteris Kalns", "2011-05-05")]);
    const partial = { ...black, roster: { complete: false, rows: [rosterRow(0, "Pēteris Kalns", "2011-05-05")] } } as ConnectionRead;
    assert.deepEqual(lineupOutcome(planRun([partial, orange], data, IN_WINDOW)), { stored: [], candidates: 1 });
  });

  test("the plan is the same whatever the order of reads and rows, and whichever connection has the smaller id", () => {
    const base = world({ black: 101, orange: 102 });
    const expected = shape(planRun(base.reads(namesakeRoster), base.data, IN_WINDOW));
    const swapped = world({ black: 102, orange: 101 });
    for (const order of permutations(swapped.reads([...namesakeRoster].reverse()))) {
      assert.deepEqual(shape(planRun(order, swapped.data, IN_WINDOW)), expected);
    }
  });
});

// ---------------------------------------------------------------------------

describe("planRun: reads that failed or were partial", () => {
  const known = snapshot({ games: [knownGame({ id: 60 })] });

  test("an empty list is a read error: no change, no «missing», nothing swept", () => {
    const plan = planRun([{ sourceId: BLACK.sourceId, state: "error", error: "lapa 1: emptyListUnconfirmed" }], known, IN_WINDOW);
    const { states, ...decisions } = plan;
    assert.deepEqual(decisions, { games: [], rosters: [], identity: [], sweep: [], logos: [], groups: [] });
    assert.deepEqual(states.get(BLACK.sourceId), { state: "error" });
  });

  test("a game disappears only from a list read whole; a partial (paged) list confirms nothing and removes nothing", () => {
    const other = observed({ externalId: "9100", date: "2026-05-09" });
    const full = planRun([readOk(BLACK.sourceId, [other])], known, IN_WINDOW);
    assert.deepEqual(full.games.find((decision) => decision.gameId === 60)!.proposals.map((draft) => draft.subjectKey), ["game:60|missing"]);
    assert.deepEqual(full.sweep, [{ sourceId: BLACK.sourceId, scopes: [{ kind: "list" }] }]);
    const partial = planRun([readOk(BLACK.sourceId, [other], { list: "partial" })], known, IN_WINDOW);
    assert.equal(partial.games.some((decision) => decision.gameId === 60), false);
    assert.deepEqual(partial.sweep, []);
    const cancelled = planRun([readOk(BLACK.sourceId, [other])], snapshot({ games: [knownGame({ id: 60, row: { status: "cancelled" } })] }), IN_WINDOW);
    assert.deepEqual(cancelled.games.find((decision) => decision.gameId === 60)!.proposals, []);
  });

  test("a shared game: one connection has it, the other did not read — the game does not change", () => {
    const shared = snapshot({ games: [knownGame({ id: 61, row: { awayEntryId: ORANGE.entryId, awayOpponentId: null }, links: [
      { sourceId: BLACK.sourceId, externalId: "9001", url: null }, { sourceId: ORANGE.sourceId, externalId: "9001", url: null },
    ] })] });
    const plan = planRun([
      readOk(BLACK.sourceId, [observed({ home: blackSide(), away: orangeSide(), score: { home: 3, away: 1 }, time: "11:00" })]),
      { sourceId: ORANGE.sourceId, state: "error", error: "HTTP 503" },
    ], shared, IN_WINDOW);
    const [decision] = plan.games;
    assert.deepEqual(decision.writes, [{ kind: "linkSeen", sourceId: BLACK.sourceId, url: null }]);
    assert.deepEqual(decision.proposals, []);
  });
});

describe("planRun: names it does not know", () => {
  test("an unknown opponent or venue is asked about by name and no game is created", () => {
    const plan = planRun([readOk(BLACK.sourceId, [observed({ away: side("Jauns Klubs", "3001") }), observed({ externalId: "9002", venueText: "Jauna halle" })])], snapshot(), IN_WINDOW);
    assert.deepEqual(plan.identity.map((draft) => `${draft.kind}:${draft.subjectKey}`), ["unknown_opponent:opponent:football|lff|Jauns Klubs", "unknown_venue:venue:lff|Jauna halle"]);
    assert.ok(plan.games.every((decision) => !decision.writes.some((write) => write.kind === "create")));
  });

  test("our club number under an opponent's name: a conflict question, the row is kept (its game is not «missing»)", () => {
    const conflicted = observed({ home: side(OPPONENT.name, BLACK.clubId), away: side("SK Piemērs", "2002") });
    const known = planRun([readOk(BLACK.sourceId, [conflicted])], snapshot({ games: [knownGame({ id: 65 })] }), IN_WINDOW);
    assert.deepEqual(known.games.find((decision) => decision.gameId === 65)!.proposals, []);
    const fresh = planRun([readOk(BLACK.sourceId, [{ ...conflicted, externalId: "9100" }])], snapshot(), IN_WINDOW);
    assert.deepEqual(fresh.identity.map((draft) => `${draft.kind}:${draft.subjectKey}`), [`id_conflict:opponent:football|lff|${OPPONENT.name}`]);
    assert.ok(fresh.games.every((decision) => decision.writes.length === 0));
  });

  test("a Viola list without our team: «which team is ours» and a partial list", () => {
    const viola = { ...connection({ sourceId: 201, entryId: BLACK.entryId }), type: "viola" as const, links: { tournament: "https://jelgavascempionats.jfcviola.lv/kalendars/?season=9" } };
    const teams = [side("Komanda A", "7"), side("Komanda B", "8")];
    const data = snapshot({ connections: [viola], games: [knownGame({ id: 62, links: [{ sourceId: 201, externalId: "55", url: null }] })] });
    const plan = planRun([readOk(201, [observed({ sourceId: 201, sourceType: "viola", home: teams[0], away: teams[1] })], { teams })], data, IN_WINDOW);
    assert.deepEqual(plan.identity.map((draft) => `${draft.kind}:${draft.subjectKey}`), ["our_team_unknown:ourteam:1|viola"]);
    assert.deepEqual(plan.identity[0].after, { teams });
    assert.deepEqual(plan.games, []);
    assert.deepEqual(plan.sweep, []);
  });

  test("an opponent logo from the LFF list: written when the sync set it last, proposed when the admin did", () => {
    const logo = "https://lff.lv/files/logo-2001.png";
    const reads = [readOk(BLACK.sourceId, [observed({ away: side(OPPONENT.name, OPPONENT.clubId, logo) })])];
    const automatic = planRun(reads, snapshot(), IN_WINDOW);
    assert.deepEqual(automatic.logos, [{ opponentId: OPPONENT.id, sourceId: BLACK.sourceId, url: logo, before: { logoUrl: null, logoPhotoId: null } }]);
    const manualData = snapshot();
    manualData.opponents[0] = { ...manualData.opponents[0], logoUrl: "https://example.test/own.png", logoManual: true };
    const manual = planRun(reads, manualData, IN_WINDOW);
    assert.deepEqual(manual.identity.map((draft) => `${draft.kind}:${draft.subjectKey}`), [`logo_manual:opponent:football|lff|${OPPONENT.name}`]);
  });
});

describe("planRun: opponent logos on their own", () => {
  test("a Viola logo fills an empty one or renews its own, and never takes the place of another site's", () => {
    const viola = { ...connection({ sourceId: 201, entryId: BLACK.entryId }), type: "viola" as const, links: { tournament: "https://jelgavascempionats.jfcviola.lv/kalendars/?season=9" } };
    const logo = "https://jelgavascempionats.jfcviola.lv/img/new.jpg";
    const reads = [readOk(201, [observed({ sourceId: 201, sourceType: "viola", away: side(OPPONENT.name, OPPONENT.clubId, logo) })])];
    const logosFor = (stored: { logoUrl: string; logoPhotoId: number } | null) => {
      const data = snapshot({ connections: [viola] });
      if (stored) data.opponents[0] = { ...data.opponents[0], ...stored };
      return planRun(reads, data, IN_WINDOW).logos.map((write) => write.url);
    };
    assert.deepEqual(logosFor(null), [logo]);
    assert.deepEqual(logosFor({ logoUrl: "https://jelgavascempionats.jfcviola.lv/img/old.jpg", logoPhotoId: 5 }), [logo]);
    assert.deepEqual(logosFor({ logoUrl: "https://lff.lv/files/logo.png", logoPhotoId: 5 }), []);
    assert.deepEqual(logosFor({ logoUrl: "/uploads/own.png", logoPhotoId: 5 }), []);
  });


  test("a logo is written even when no game of the run has writes", () => {
    const logo = "https://lff.lv/files/logo-2001.png";
    // A manual game of that date and sides: the run only asks «is it this game?» and writes nothing about games.
    const data = snapshot({ games: [knownGame({ id: 65, links: [] })] });
    const plan = planRun([readOk(BLACK.sourceId, [observed({ away: side(OPPONENT.name, OPPONENT.clubId, logo) })])], data, IN_WINDOW);
    assert.deepEqual(plan.games.flatMap((decision) => decision.writes), []);
    assert.deepEqual(plan.logos.map((write) => `${write.opponentId}:${write.url}`), [`${OPPONENT.id}:${logo}`]);
  });
});

describe("planRun: what may be swept", () => {
  test("the list when read whole, the protocols read, the roster when read whole", () => {
    const data: SyncSnapshot = snapshot({ games: [knownGame({ id: 63 })] });
    const plan = planRun([readOk(BLACK.sourceId, [observed({ protocol: { kind: "read", protocol: protocol() } })], { roster: { complete: true, rows: [] } })], data, IN_WINDOW);
    assert.deepEqual(plan.sweep, [{ sourceId: BLACK.sourceId, scopes: [{ kind: "list" }, { kind: "protocol", gameId: 63 }, { kind: "roster", entryId: BLACK.entryId }] }]);
  });
});

describe("planRun: order of everything", () => {
  test("shuffled reads and rows give the very same plan", () => {
    const data = snapshot({ games: [knownGame({ id: 64, row: { homeScore: 1, awayScore: 0 } })], players: [KNOWN] });
    const black = [
      observed({ score: { home: 2, away: 0 } }),
      observed({ externalId: null, time: "10:00", date: "2026-05-09" }),
      observed({ externalId: null, time: "16:00", date: "2026-05-09" }),
      observed({ externalId: "9003", away: side("Jauns Klubs", "3001"), venueText: "Jauna halle" }),
    ];
    const orange = [observed({ sourceId: ORANGE.sourceId, externalId: "9004", home: orangeSide(), venueText: VENUE.name })];
    const roster = [rosterRow(0, "Pēteris Kalns", "2011-05-05"), rosterRow(1, "Pēteris Kalns", "2010-01-01"), rosterRow(2, "Jauns Spēlētājs", null)];
    const expected = JSON.stringify(planRun([readOk(BLACK.sourceId, black, { roster: { complete: true, rows: roster } }), readOk(ORANGE.sourceId, orange)], data, IN_WINDOW));
    for (const rows of permutations(black)) {
      const reads = [readOk(ORANGE.sourceId, orange), readOk(BLACK.sourceId, rows, { roster: { complete: true, rows: [...roster].reverse() } })];
      assert.equal(JSON.stringify(planRun(reads, data, IN_WINDOW)), expected);
    }
  });
});

describe("planRun: home and away of a known game", () => {
  // Stored: the opponent at home, Black away. The source lists Black first.
  const reversed = () => snapshot({ games: [knownGame({ id: 80, row: { homeEntryId: null, homeOpponentId: OPPONENT.id, awayEntryId: BLACK.entryId, awayOpponentId: null } })] });

  test("a row listing the sides the other way round is turned: score and protocol sides land on the right team", () => {
    const goal = { kind: "goal" as const, side: "home" as const, minute: 5, addedMinutes: null, second: null, sequence: 1, player: { name: "Ivars Nezināms", personId: null }, secondPlayer: null };
    const row = observed({ score: { home: 2, away: 1 }, protocol: { kind: "read", protocol: protocol({ events: [goal] }) } });
    const plan = planRun([readOk(BLACK.sourceId, [row])], reversed(), IN_WINDOW);
    const decision = plan.games.find((game) => game.gameId === 80)!;
    const update = decision.writes.find((write) => write.kind === "update");
    assert.deepEqual(update && update.kind === "update" ? [update.fields.homeScore, update.fields.awayScore] : null, [1, 2]);
    const replace = decision.writes.find((write) => write.kind === "replaceProtocol");
    assert.deepEqual(replace && replace.kind === "replaceProtocol" ? replace.protocol.events.map((event) => event.side) : null, ["away"]);
    // The question about the scorer is about our side as stored (away).
    assert.ok(decision.proposals.some((draft) => draft.kind === "unknown_person" && draft.subjectKey.includes("|away|")));
  });

  test("a manual game entered the other way round is «is it this game?» (marked reversed), never a second game", () => {
    const data = reversed();
    data.games[0].links = [];
    const plan = planRun([readOk(BLACK.sourceId, [observed()])], data, IN_WINDOW);
    assert.equal(plan.games.some((decision) => decision.writes.some((write) => write.kind === "create")), false);
    assert.deepEqual(plan.games.flatMap((decision) => decision.proposals.map((draft) => draft.kind)), ["same_game"]);
  });
});

describe("planRun: one real game is never split in two by the run", () => {
  const linked = (externalId: string | null, row: Record<string, unknown> = {}, manualFields: KnownGameField[] = []) =>
    snapshot({ games: [knownGame({ id: 81, links: [{ sourceId: BLACK.sourceId, externalId, url: null }], row, manualFields })] });
  const kinds = (plan: RunPlan) => plan.games.flatMap((decision) => [...decision.writes.map((write) => write.kind), ...decision.proposals.map((draft) => draft.kind)]).sort();

  test("number gained: the link without a number gets it; no new game, nothing missing", () => {
    const plan = planRun([readOk(BLACK.sourceId, [observed({ externalId: "9002" })])], linked(null), IN_WINDOW);
    assert.deepEqual(plan.games.map((decision) => decision.gameId), [81]);
    assert.deepEqual(kinds(plan), ["linkNumber", "linkSeen"]);
    assert.deepEqual(plan.games[0].writes.find((write) => write.kind === "linkNumber"), { kind: "linkNumber", sourceId: BLACK.sourceId, externalId: "9002" });
  });

  test("number lost: the same date, sides and time is that game; its number is kept; nothing missing", () => {
    const plan = planRun([readOk(BLACK.sourceId, [observed({ externalId: null })])], linked("9001"), IN_WINDOW);
    assert.deepEqual(plan.games.map((decision) => decision.gameId), [81]);
    assert.deepEqual(kinds(plan), ["linkSeen"]);
  });

  test("time moved by the admin on a link without a number: that game, the source's time is a proposal", () => {
    const plan = planRun([readOk(BLACK.sourceId, [observed({ externalId: null, time: "10:00" })])], linked(null, { startTime: "12:00" }, ["startTime"]), IN_WINDOW);
    assert.deepEqual(plan.games.map((decision) => decision.gameId), [81]);
    assert.deepEqual(kinds(plan), ["linkSeen", "manual_differs"]);
  });

  test("number replaced, or time changed by the source on a link without a number: a question, no new game, nothing missing", () => {
    for (const [row, data] of [[observed({ externalId: "9002" }), linked("9001")], [observed({ externalId: null, time: "12:00" }), linked(null)]] as const) {
      const plan = planRun([readOk(BLACK.sourceId, [row])], data, IN_WINDOW);
      assert.deepEqual(kinds(plan), ["same_game"]);
      assert.deepEqual(plan.games.find((decision) => decision.gameId === null)?.proposals.map((draft) => draft.kind), ["same_game"]);
    }
  });

  test("number gained on a shared game: Black's link gets it, Orange's row joins the same game, in every order", () => {
    const data = snapshot({ games: [knownGame({ id: 83, row: { awayEntryId: ORANGE.entryId, awayOpponentId: null }, links: [{ sourceId: BLACK.sourceId, externalId: null, url: null }] })] });
    const row = (sourceId: number) => observed({ sourceId, externalId: "9002", home: blackSide(), away: orangeSide() });
    for (const reads of permutations([readOk(BLACK.sourceId, [row(BLACK.sourceId)]), readOk(ORANGE.sourceId, [row(ORANGE.sourceId)])])) {
      const plan = planRun(reads, data, IN_WINDOW);
      assert.deepEqual(plan.games.map((decision) => decision.gameId), [83]);
      assert.deepEqual(plan.games[0].writes, [
        { kind: "linkSeen", sourceId: BLACK.sourceId, url: null },
        { kind: "linkNumber", sourceId: BLACK.sourceId, externalId: "9002" },
        { kind: "linkAdd", sourceId: ORANGE.sourceId, externalId: "9002", url: null },
      ]);
    }
  });

  test("another number on the same day while the old number is still listed: two games", () => {
    const plan = planRun([readOk(BLACK.sourceId, [observed(), observed({ externalId: "9002", time: "16:00" })])], linked("9001"), IN_WINDOW);
    assert.ok(plan.games.some((decision) => decision.writes.some((write) => write.kind === "create")));
  });
});

describe("planRun: a game number in the list counts as seen", () => {
  test("a listed number whose sides are not recognised as ours is not «missing»", () => {
    const strangers = observed({ home: side("Nepazīstami", "7777"), away: side("Arī nepazīstami", "7778") });
    const plan = planRun([readOk(BLACK.sourceId, [strangers])], snapshot({ games: [knownGame({ id: 82 })] }), IN_WINDOW);
    assert.deepEqual(plan.games.flatMap((decision) => decision.proposals), []);
  });
});
