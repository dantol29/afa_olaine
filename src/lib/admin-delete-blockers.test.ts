import assert from "node:assert/strict";
import { before, describe, test } from "node:test";

import * as schema from "@/db/schema";
import { deleteChampionship } from "@/app/admin/(protected)/cempionati/championship-writes";
import { deleteEntry } from "@/app/admin/(protected)/cempionati/entry-writes";
import { deleteSource } from "@/app/admin/(protected)/cempionati/source-writes";
import { deleteTeam } from "@/app/admin/(protected)/komandas/team-writes";
import { deleteOpponent } from "@/app/admin/(protected)/pretinieki/opponent-writes";
import { deleteSeason, deleteSport } from "@/app/admin/(protected)/sezonas/sport-writes";
import { deletePlayer } from "@/app/admin/(protected)/speletaji/player-writes";
import { deleteStaff } from "@/app/admin/(protected)/vadiba/staff-writes";
import { deleteVenue } from "@/app/admin/(protected)/vietas/venue-writes";

import { journalMark, journalSince } from "../../test/admin-content";
import { applySchema, db, TEST_ADMIN_ID, insertTestAdmin } from "../../test/db";
import { type Dataset, insertDataset } from "../../test/dataset";
import type { AdminWrite } from "@/lib/write/audit-write";

import { type DeletableKind, deleteBlocker } from "./admin-delete-blockers";
import { deleteRole } from "../../test/admin-rows";

// What a screen says before "yes" is what the write refuses with: one rule per kind of record.

const afterCommit = () => {};
const by = { userId: TEST_ADMIN_ID, afterCommit };
const WRITES: Record<DeletableKind, (id: number, done: AdminWrite) => Promise<object>> = {
  sport: deleteSport, season: deleteSeason, championship: deleteChampionship, entry: deleteEntry, source: deleteSource,
  team: deleteTeam, player: deletePlayer, staff: deleteStaff, role: deleteRole, venue: deleteVenue, opponent: deleteOpponent,
};

let data: Dataset;
/** One record of each kind that something refers to. */
let used: Record<DeletableKind, number>;
let workedEntry: number;

before(async () => {
  await applySchema();
  await insertTestAdmin();
  data = await insertDataset(db);
  const at = { createdAt: 1 };
  const [game] = await db.select().from(schema.games).limit(1);
  const [championship] = await db.select().from(schema.championships).limit(1);
  const [entry] = await db.select().from(schema.entries).limit(1);
  const [role] = await db.select().from(schema.staffRoles).limit(1);
  const [article] = await db.select().from(schema.articles).limit(1);
  // An entry without games whose connection has worked.
  const [idle] = await db.insert(schema.entries).values({ championshipId: championship.id, name: "AFA Olaine-3", ...at }).returning();
  const [source] = await db.insert(schema.sources).values({ entryId: idle.id, type: "lff", ...at }).returning();
  await db.insert(schema.gameSources).values({ gameId: game.id, sourceId: source.id, lastSeenAt: 1, ...at });
  await db.update(schema.sports).set({ mainTeamId: data.teams.main });
  workedEntry = idle.id;
  used = {
    sport: data.sports.football, season: championship.seasonId, championship: championship.id, entry: entry.id, source: source.id,
    team: data.teams.footballU15, player: data.players.namesakeOlder, staff: article.authorStaffId!, role: role.id,
    venue: data.venues.stadium, opponent: data.opponents.paraugciems,
  };
});

describe("deleteBlocker and the write say the same", () => {
  for (const kind of Object.keys(WRITES) as DeletableKind[]) {
    test(kind, async () => {
      const blocker = await deleteBlocker(db, kind, used[kind]);
      assert.match(blocker ?? "", /nevar dzēst/);
      const mark = await journalMark();
      assert.deepEqual(await WRITES[kind](used[kind], by), { error: blocker });
      assert.deepEqual(await journalSince(mark), []);
    });
  }

  test("a sport's main team", async () => {
    const blocker = await deleteBlocker(db, "team", data.teams.main);
    assert.match(blocker ?? "", /pamatkomanda/);
    assert.deepEqual(await deleteTeam(data.teams.main, by), { error: blocker });
  });

  test("an entry whose connection has worked", async () => {
    const blocker = await deleteBlocker(db, "entry", workedEntry);
    assert.match(blocker ?? "", /^Pieteikumu nevar dzēst: .*avots jau ir strādājis/);
    assert.deepEqual(await deleteEntry(workedEntry, by), { error: blocker });
  });

  test("a record nothing refers to has no blocker, and neither has one already gone", async () => {
    const [venue] = await db.insert(schema.venues).values({ name: "Tukšais laukums", createdAt: 1 }).returning();
    assert.equal(await deleteBlocker(db, "venue", venue.id), null);
    assert.ok("ok" in await deleteVenue(venue.id, by));
    assert.equal(await deleteBlocker(db, "venue", venue.id), null);
  });
});
