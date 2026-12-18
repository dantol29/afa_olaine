import assert from "node:assert/strict";
import { before, describe, test } from "node:test";

import { and, eq } from "drizzle-orm";

import * as schema from "@/db/schema";
import { mergePlayers, planPlayerMerge } from "@/app/admin/(protected)/speletaji/player-merge-writes";
import { proposalReferences } from "@/lib/admin-merge/proposal-references";
import { createMapFetcher, type MapPage } from "@/lib/sync/fetch";
import { runSync } from "@/lib/sync/pipeline";
import { applyProposal } from "@/lib/sync/proposals/answer";
import { proposalVersion } from "@/lib/sync/proposals/version";
import { createHarness, type Harness } from "@/lib/sync/run/run-test-support";
import { startSyncRun } from "@/lib/sync/run/start";
import type { ProposalKind } from "@/lib/sync/types";
import { withWrite } from "@/lib/write/audit-write";
import { insertDataset } from "../../../test/dataset";
import { applySchema, db, TEST_ADMIN_ID, insertTestAdmin } from "../../../test/db";
import { formData } from "../../../test/form";
import { BLACK_TEAM_URL, CID, CLUBS, insertSyncData, ORANGE_TEAM_URL, PEOPLE, type SyncData } from "../../../test/sync-database";
import { lffProtocolPage, lffTeamPage, type PageEvent, type PageGame } from "../../../test/sync-pages";
import { proposalRows, protocolUrl, runRows } from "../../../test/sync-run";

// An open "protocol changed in the source" proposal that names a player who is then merged away: the merge points it
// at the player that stays (it does not close it), and "apply" writes the source's protocol with that player, no
// missing reference. The protocol was made manual by the admin, so the source's new version is only proposed. Real
// time, the site's database (the merge writes through it). Every name is invented.

const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;
const afterCommit = () => {};
const by = { userId: TEST_ADMIN_ID, afterCommit };
const rigaDate = (time: number) => new Date(time).toLocaleDateString("sv-SE", { timeZone: "Europe/Riga" });

const played: PageGame = {
  id: "9301", date: rigaDate(Date.now() - DAY), time: "10:00", home: CLUBS.black, away: CLUBS.opponent, score: [2, 1], protocol: "/speles/game-9301/",
};
const orangeGame: PageGame = { id: "9302", date: rigaDate(Date.now() + 14 * DAY), time: "12:00", home: CLUBS.otherOpponent, away: CLUBS.orange, protocol: null };
const goals: PageEvent[] = [
  { side: "home", kind: "goal", minute: 20, player: { name: "Izdomāts Dublis" } },
  { side: "home", kind: "goal", minute: 30, player: { name: PEOPLE.striker.name, id: PEOPLE.striker.lffId } },
  { side: "away", kind: "goal", minute: 60, player: { name: "Viesis Vārtnieks" } },
];
const rosterRow = (person: { name: string; lffId: string; birthdate: string }) => ({ personId: person.lffId, name: person.name, birthDate: person.birthdate });

let sync: SyncData;
let harness: Harness;
const pages: Record<string, MapPage> = {};
let duplicate: number;
let kept: number;

function setPages(events: PageEvent[]) {
  pages[BLACK_TEAM_URL] = lffTeamPage({ cid: CID, club: CLUBS.black, games: [played], roster: [rosterRow(PEOPLE.striker), rosterRow(PEOPLE.midfielder)] });
  pages[ORANGE_TEAM_URL] = lffTeamPage({ cid: CID, club: CLUBS.orange, games: [orangeGame], roster: [rosterRow(PEOPLE.orangePlayer)] });
  pages[protocolUrl(played.protocol!)] = lffProtocolPage({ cid: CID, date: played.date, time: played.time!, home: played.home, away: played.away, score: played.score!, events });
}

async function nextRun() {
  harness.clock = Math.max(harness.clock, Date.now()) + HOUR;
  let later: (() => Promise<void>) | undefined;
  const answer = await startSyncRun({ kind: "all" }, null, harness.deps, runSync, (callback) => {
    later = callback;
  });
  assert.ok("runId" in answer, JSON.stringify(answer));
  await later!();
  const run = (await runRows(db)).at(-1)!;
  assert.deepEqual([run.status, run.errorText], ["success", null]);
}

const openOf = async (kind: ProposalKind) => (await proposalRows(db)).filter((row) => row.status === "open" && row.kind === kind);
const gameId = async () => (await db.select().from(schema.gameSources).where(eq(schema.gameSources.externalId, played.id!)))[0].gameId;
const namesPlayers = (row: typeof schema.syncProposals.$inferSelect) => proposalReferences({
  kind: row.kind as ProposalKind, subjectKey: row.subjectKey, before: JSON.parse(row.beforeJson ?? "null"), after: JSON.parse(row.afterJson ?? "null"),
}).players;

before(async () => {
  await applySchema();
  await insertTestAdmin();
  const data = await insertDataset(db);
  sync = await insertSyncData(db, data, { realClock: true });
  kept = sync.players.midfielder;
  harness = createHarness(db);
  harness.clock = Date.now();
  harness.deps.fetcher = createMapFetcher(pages);
  setPages(goals);
  duplicate = (await withWrite({ actor: "admin", userId: TEST_ADMIN_ID, afterCommit }, (writer) => writer.insert(schema.players, {
    name: "Dublis Izdomāts", birthdate: "2011-01-01", adminNote: "datums aptuvens", status: "active", isVisible: false, createdAt: Date.now(),
  }), db)).id;
});

describe("an open protocol proposal naming a player merged away", () => {
  test("set-up: the duplicate scores by the admin's answer, the admin edits the protocol, the source changes it: a proposal", async () => {
    await nextRun();
    const [question] = await openOf("unknown_person");
    assert.deepEqual(await applyProposal({ proposalId: question.id, version: proposalVersion(question), choice: { kind: "player", playerId: duplicate } },
      { userId: TEST_ADMIN_ID, db, afterCommit, now: () => harness.clock }), { ok: true });
    const [awayGoal] = await db.select().from(schema.gameEvents).where(and(eq(schema.gameEvents.gameId, await gameId()), eq(schema.gameEvents.side, "away")));
    await withWrite({ actor: "admin", userId: TEST_ADMIN_ID, afterCommit }, (writer) => writer.update(schema.gameEvents, { id: awayGoal.id }, { minute: 61 }), db);
    setPages([...goals, { side: "away", kind: "yellow", minute: 70, player: { name: "Viesis Vārtnieks" } }]);
    await nextRun();
    const [proposal] = await openOf("protocol_changed");
    assert.ok(proposal, "only proposed: the protocol is manual");
    assert.ok(namesPlayers(proposal).has(duplicate));
  });

  test("the merge points the proposal at the kept player and leaves it open", async () => {
    const plan = await planPlayerMerge(kept, duplicate, db);
    assert.ok("ok" in plan, JSON.stringify(plan));
    assert.equal(plan.ok.protocolProposals, 1);
    const result = await mergePlayers(kept, formData({ mergedId: String(duplicate), version: plan.ok.version }), by);
    assert.ok("ok" in result, JSON.stringify(result));
    const [proposal] = await openOf("protocol_changed");
    assert.ok(proposal, "still open");
    assert.ok(!namesPlayers(proposal).has(duplicate) && namesPlayers(proposal).has(kept));
  });

  test("\"apply\" writes the source's protocol with the kept player; the next run succeeds and asks nothing", async () => {
    const [proposal] = await openOf("protocol_changed");
    assert.deepEqual(await applyProposal({ proposalId: proposal.id, version: proposalVersion(proposal) }, { userId: TEST_ADMIN_ID, db, afterCommit, now: () => harness.clock }), { ok: true });
    const events = await db.select().from(schema.gameEvents).where(eq(schema.gameEvents.gameId, await gameId()));
    assert.equal(events.length, 4);
    assert.deepEqual(events.filter((event) => event.side === "home").map((event) => event.playerId).sort(), [sync.players.striker, kept].sort());
    await nextRun();
    assert.deepEqual((await proposalRows(db)).filter((row) => row.status === "open").map((row) => row.kind), []);
  });
});
