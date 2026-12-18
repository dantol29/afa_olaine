import assert from "node:assert/strict";
import { before, describe, test } from "node:test";

import { eq } from "drizzle-orm";

import * as schema from "@/db/schema";
import { mergeOpponent, planOpponentMerge } from "@/app/admin/(protected)/pretinieki/opponent-writes";
import { createMapFetcher, type MapPage } from "@/lib/sync/fetch";
import { runSync } from "@/lib/sync/pipeline";
import { createHarness, type Harness } from "@/lib/sync/run/run-test-support";
import { startSyncRun } from "@/lib/sync/run/start";
import { withWrite } from "@/lib/write/audit-write";
import { insertDataset, type Dataset } from "../../../test/dataset";
import { applySchema, db, TEST_ADMIN_ID, insertTestAdmin } from "../../../test/db";
import { formData } from "../../../test/form";
import { BLACK_TEAM_URL, CID, CLUBS, insertSyncData, ORANGE_TEAM_URL, PEOPLE } from "../../../test/sync-database";
import { lffTeamPage, type PageClub, type PageGame } from "../../../test/sync-pages";
import { proposalRows, runRows } from "../../../test/sync-run";

// The logo an opponent takes over in a merge (it had none, the merged one had one) keeps who chose it: the admin's
// choice stays the admin's, so the sync only proposes another logo; a logo the sync set stays the sync's to change.
// Real runs on the site's own database (the merge writes through it), real clock. Every name is invented.

const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;
const afterCommit = () => {};
const by = { userId: TEST_ADMIN_ID, afterCommit };
const OWN_LOGO = "/uploads/logos/izdomats.png";
const NEW_SOURCE_LOGO = "https://lff.lv/files/images_comet/xx/0/_resized/cits_110_110_wg.png";

const adminChosen: PageClub = { name: "FK Logo Pirmie", clubId: "2006" };
const syncChosen: PageClub = { name: "FK Logo Otrie", clubId: "2007" };

let data: Dataset;
let harness: Harness;
const opponents = { adminChosen: 0, adminTarget: 0, syncChosen: 0, syncTarget: 0 };
const pages: Record<string, MapPage> = {};

const dateIn = (days: number) => new Date(Date.now() + days * DAY).toISOString().slice(0, 10);
const rosterRow = (person: { name: string; lffId: string; birthdate: string }) => ({ personId: person.lffId, name: person.name, birthDate: person.birthdate });

function setPages(second: PageClub) {
  const games: PageGame[] = [
    { id: "9201", date: dateIn(10), time: "15:00", home: CLUBS.black, away: adminChosen, protocol: null },
    { id: "9202", date: dateIn(11), time: "15:00", home: CLUBS.black, away: second, protocol: null },
  ];
  pages[BLACK_TEAM_URL] = lffTeamPage({ cid: CID, club: CLUBS.black, games, roster: [rosterRow(PEOPLE.striker), rosterRow(PEOPLE.midfielder)] });
  pages[ORANGE_TEAM_URL] = lffTeamPage({
    cid: CID, club: CLUBS.orange, roster: [rosterRow(PEOPLE.orangePlayer)],
    games: [{ id: "9203", date: dateIn(12), time: "12:00", home: CLUBS.otherOpponent, away: CLUBS.orange, protocol: null }],
  });
}

async function nextRun() {
  harness.clock = Date.now() + HOUR;
  let later: (() => Promise<void>) | undefined;
  const answer = await startSyncRun({ kind: "all" }, null, harness.deps, runSync, (callback) => {
    later = callback;
  });
  assert.ok("runId" in answer, JSON.stringify(answer));
  await later!();
  assert.deepEqual((await runRows(db)).slice(-3).map((row) => row.status), ["success", "success", "success"]);
}

const logoOf = async (opponentId: number) => (await db.select({ url: schema.photos.url }).from(schema.opponents)
  .leftJoin(schema.photos, eq(schema.photos.id, schema.opponents.logoPhotoId)).where(eq(schema.opponents.id, opponentId)))[0].url;
const logoQuestions = async () => (await proposalRows(db)).filter((row) => row.status === "open" && row.kind === "logo_manual")
  .map((row) => [JSON.parse(row.beforeJson!), JSON.parse(row.afterJson!)]);

async function merge(mergedId: number, targetId: number) {
  const plan = await planOpponentMerge(mergedId, targetId, db);
  assert.ok("ok" in plan);
  assert.deepEqual(await mergeOpponent(mergedId, formData({ targetId: String(targetId), version: plan.ok.version }), by), { ok: { targetId } });
}

before(async () => {
  await applySchema();
  await insertTestAdmin();
  data = await insertDataset(db);
  await insertSyncData(db, data, { realClock: true });
  const opponent = async (name: string) =>
    (await db.insert(schema.opponents).values({ sportId: data.sports.football, name, createdAt: Date.UTC(2026, 0, 1) }).returning())[0].id;
  opponents.adminChosen = await opponent(adminChosen.name);
  opponents.adminTarget = await opponent("FK Mērķis Pirmie");
  opponents.syncChosen = await opponent(syncChosen.name);
  opponents.syncTarget = await opponent("FK Mērķis Otrie");
  harness = createHarness(db);
  harness.deps.fetcher = createMapFetcher(pages);
  setPages(syncChosen);
});

describe("an opponent taking over the merged one's logo", () => {
  test("set up: the sync gives both duplicates the source's logo; the admin picks an own logo for the first", async () => {
    await nextRun();
    assert.match(await logoOf(opponents.syncChosen) ?? "", /^https:\/\/lff\.lv\/files\//);
    const [own] = await db.insert(schema.photos).values({ url: OWN_LOGO, createdAt: Date.now() }).returning();
    await withWrite({ actor: "admin", userId: TEST_ADMIN_ID, afterCommit }, (writer) => writer.update(schema.opponents, { id: opponents.adminChosen }, { logoPhotoId: own.id }), db);
    await merge(opponents.adminChosen, opponents.adminTarget);
    await merge(opponents.syncChosen, opponents.syncTarget);
    assert.equal(await logoOf(opponents.adminTarget), OWN_LOGO);
    assert.match(await logoOf(opponents.syncTarget) ?? "", /^https:\/\/lff\.lv\/files\//);
  });

  test("the admin's logo stays the admin's: the source's logo is only proposed", async () => {
    await nextRun();
    assert.equal(await logoOf(opponents.adminTarget), OWN_LOGO);
    const questions = await logoQuestions();
    assert.equal(questions.length, 1);
    assert.equal(questions[0][0], OWN_LOGO);
  });

  test("the sync's logo stays the sync's: a new one in the source is written without a question", async () => {
    setPages({ ...syncChosen, logo: NEW_SOURCE_LOGO });
    await nextRun();
    assert.equal(await logoOf(opponents.syncTarget), NEW_SOURCE_LOGO);
    assert.equal((await logoQuestions()).length, 1, "still only the question about the admin's logo");
  });
});
