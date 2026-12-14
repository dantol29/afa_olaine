import assert from "node:assert/strict";
import { before, describe, test } from "node:test";

import { eq } from "drizzle-orm";

import * as schema from "@/db/schema";
import { ORDER_FIELD } from "@/lib/admin-batch-fields";
import { listVersion } from "@/lib/admin-list-order";
import { rosterSeasonChoices } from "@/lib/admin-roster-seasons";
import { draftSeasonLines } from "@/lib/list-order-previews";
import { compareSeasonsFreshestFirst } from "@/lib/rules/player-display";

import { journalMark, journalSince, journalSummary } from "../../../../../test/admin-content";
import { applySchema, db, TEST_ADMIN_ID, insertTestAdmin } from "../../../../../test/db";
import { type Dataset, insertDataset } from "../../../../../test/dataset";
import { formData } from "../../../../../test/form";
import { deleteSeason, deleteSport, readSeasonCircles, saveSeason, saveSeasonOrder, saveSport } from "./sport-writes";

// The Sezonas screen: the sport's card is the one place that edits the section description, the main team and the
// current season, and the links are checked inside the write whichever way they would break. Seasons keep their
// sport. Club records are deleted only while nothing refers to them, with a message instead of a database error.

let data: Dataset;
const afterCommit = () => {};
const by = { userId: TEST_ADMIN_ID, afterCommit };

async function sport(id: number) {
  const [row] = await db.select().from(schema.sports).where(eq(schema.sports.id, id));
  return row;
}

function futsalCard(changes: Record<string, string> = {}) {
  return formData({
    name: "Futzāls", description: "<p>Futzāls ziemā.</p>",
    mainTeamId: String(data.teams.futsalU15), currentSeasonId: String(data.seasons.futsal), ...changes,
  });
}

before(async () => {
  await applySchema();
  await insertTestAdmin();
  data = await insertDataset(db);
});

describe("saveSport", () => {
  test("the futsal description is saved here, sanitized, as one journaled admin update; the key never changes", async () => {
    const mark = await journalMark();
    const result = await saveSport(data.sports.futsal, futsalCard({
      key: "beach", description: "<p>Jauns <script>x()</script>teksts</p><table><tbody><tr><td>A</td></tr></tbody></table>",
    }), by);
    assert.deepEqual(result, { ok: { id: data.sports.futsal } });
    const journal = await journalSince(mark);
    assert.deepEqual(journalSummary(journal), ["sports update"]);
    assert.equal(journal[0].actor, "admin");
    const saved = await sport(data.sports.futsal);
    assert.equal(saved.key, "futsal", "the key given on an edit is ignored");
    assert.ok(!saved.description?.includes("script"));
    assert.ok(saved.description?.includes("<table>"), "tables of the futsal text survive the editor");
  });

  test("an emptied editor stores no description; an unchanged save writes nothing", async () => {
    await saveSport(data.sports.futsal, futsalCard({ description: "<p></p>" }), by);
    assert.equal((await sport(data.sports.futsal)).description, null);
    const mark = await journalMark();
    assert.ok("ok" in await saveSport(data.sports.futsal, futsalCard({ description: "" }), by));
    assert.deepEqual(await journalSince(mark), []);
  });

  test("a main team of another sport, an inactive main team and a season of another sport are refused", async () => {
    const mark = await journalMark();
    assert.deepEqual(
      await saveSport(data.sports.futsal, futsalCard({ mainTeamId: String(data.teams.footballU15) }), by),
      { error: "Pamatkomandai jābūt šī sporta veida komandai." },
    );
    assert.deepEqual(
      await saveSport(data.sports.futsal, futsalCard({ currentSeasonId: String(data.seasons.football) }), by),
      { error: "Sezonai mājaslapā jābūt šī sporta veida sezonai." },
    );
    const [inactive] = await db.insert(schema.teams).values({ sportId: data.sports.futsal, name: "U19", gender: "male", isActive: false, createdAt: 1 }).returning();
    assert.deepEqual(
      await saveSport(data.sports.futsal, futsalCard({ mainTeamId: String(inactive.id) }), by),
      { error: "Pamatkomandai jābūt aktīvai komandai." },
    );
    assert.deepEqual(await journalSince(mark), [], "a refused save leaves nothing");
    assert.equal((await sport(data.sports.futsal)).mainTeamId, data.teams.futsalU15);
  });

  test("a new sport needs a key; key and name are unique", async () => {
    assert.deepEqual(await saveSport(null, formData({ name: "Pludmale" }), by), {
      error: "Atslēga ir obligāta: mazie latīņu burti, cipari un domuzīmes (piem., futsal).",
    });
    assert.deepEqual(await saveSport(null, formData({ key: "futsal", name: "Pludmale" }), by), { error: "Sporta veids ar šādu atslēgu jau ir." });
    assert.deepEqual(await saveSport(null, formData({ key: "beach", name: "Futbols" }), by), { error: "Sporta veids ar šādu nosaukumu jau ir." });
    const created = await saveSport(null, formData({ key: "beach", name: "Pludmales futbols", mainTeamId: "", currentSeasonId: "" }), by);
    assert.ok("ok" in created);
    assert.equal((await sport(created.ok.id)).key, "beach");
  });
});

describe("deleteSport", () => {
  test("a sport with seasons and teams is refused with what refers to it; an unused one is deleted", async () => {
    const refused = await deleteSport(data.sports.football, by);
    assert.ok("error" in refused);
    assert.match(refused.error, /^Sporta veidu nevar dzēst: uz to atsaucas citi ieraksti \(/);
    assert.match(refused.error, /sezonas: 1/);
    assert.match(refused.error, /komandas: 2/);
    const created = await saveSport(null, formData({ key: "tmp", name: "Pagaidu" }), by);
    assert.ok("ok" in created);
    const mark = await journalMark();
    assert.deepEqual(await deleteSport(created.ok.id, by), { ok: null });
    assert.deepEqual(journalSummary(await journalSince(mark)), ["sports delete"]);
  });
});

describe("saveSeason and deleteSeason", () => {
  const season = async (id: number) => (await db.select().from(schema.seasons).where(eq(schema.seasons.id, id)))[0];

  test("a new season stands freshest; an edit keeps its place, whatever is sent", async () => {
    const orders = (await db.select().from(schema.seasons).where(eq(schema.seasons.sportId, data.sports.football)))
      .flatMap((row) => (row.sortOrder === null ? [] : [row.sortOrder]));
    const highest = Math.max(...orders);
    const created = await saveSeason(null, data.sports.football, formData({ name: "Bez secības" }), by);
    assert.ok("ok" in created, JSON.stringify(created));
    assert.equal((await season(created.ok.id)).sortOrder, highest + 1);
    assert.ok("ok" in await saveSeason(created.ok.id, null, formData({ name: "Ar citu vārdu" }), by));
    assert.deepEqual([(await season(created.ok.id)).name, (await season(created.ok.id)).sortOrder], ["Ar citu vārdu", highest + 1]);
    assert.ok("ok" in await deleteSeason(created.ok.id, by));
  });

  test("a season is created in its sport; its name is unique within the sport only; an edit keeps the sport", async () => {
    const created = await saveSeason(null, data.sports.football, formData({ name: "2027" }), by);
    assert.ok("ok" in created);
    assert.deepEqual(await saveSeason(null, data.sports.football, formData({ name: "2027" }), by), {
      error: "Šim sporta veidam jau ir sezona ar šādu nosaukumu.",
    });
    assert.ok("ok" in await saveSeason(null, data.sports.futsal, formData({ name: "2027" }), by));
    assert.ok("ok" in await saveSeason(created.ok.id, data.sports.futsal, formData({ name: "2027." }), by));
    const saved = await season(created.ok.id);
    assert.deepEqual([saved.sportId, saved.name], [data.sports.football, "2027."]);
  });

  test("the arrows number only the moved sport, and the drafts are as the window said", async () => {
    const circles = await readSeasonCircles(db);
    const group = `s${data.sports.football}`;
    const shown = circles.find((circle) => group in circle.groups)!.groups[group];
    assert.ok(shown.length > 1);
    const order = [shown.at(-1)!, ...shown.slice(0, -1)];
    const rows = await db.select().from(schema.seasons).where(eq(schema.seasons.sportId, data.sports.football));
    const [{ currentSeasonId }] = await db.select().from(schema.sports).where(eq(schema.sports.id, data.sports.football));
    const said = draftSeasonLines([{ group, currentSeasonId, seasons: shown.map((id) => rows.find((row) => row.id === id)!) }], { [group]: order });
    const futsal = async () => (await db.select().from(schema.seasons).where(eq(schema.seasons.sportId, data.sports.futsal))).map((row) => row.sortOrder);
    const before = await futsal();

    const send = (version: string) => formData({ [ORDER_FIELD]: version, [`order:${group}`]: order.join() });
    const mark = await journalMark();
    assert.deepEqual(await saveSeasonOrder(send("stale"), by), { error: "Saraksts mainījies; pārlādējiet lapu.", rowErrors: {} });
    assert.deepEqual(await saveSeasonOrder(formData({ [ORDER_FIELD]: listVersion(circles), [`order:${group}`]: shown.slice(1).join() }), by), {
      error: "Nederīgi dati. Pārlādējiet lapu.",
    });
    assert.deepEqual(await journalSince(mark), []);

    assert.ok("ok" in await saveSeasonOrder(send(listVersion(circles)), by));
    const after = await db.select().from(schema.seasons).where(eq(schema.seasons.sportId, data.sports.football));
    assert.deepEqual(after.sort(compareSeasonsFreshestFirst).map((row) => row.id), order);
    assert.ok((await journalSince(mark)).every((entry) => entry.table === "seasons" && entry.action === "update"));
    assert.deepEqual(await futsal(), before);
    const drafts = (list: typeof after) => rosterSeasonChoices(list, currentSeasonId).filter((row) => row.isDraft).map((row) => row.name);
    const [was, becomes] = [drafts(rows), drafts(after)];
    assert.deepEqual(said.sort(), [
      ...becomes.filter((name) => !was.includes(name)).map((name) => `Sezona „${name}” kļūs par melnrakstu.`),
      ...was.filter((name) => !becomes.includes(name)).map((name) => `Sezona „${name}” vairs nebūs melnraksts.`),
    ].sort());
    assert.ok(said.length > 0);
  });

  test("the current season and a season with rosters are refused; an unused season is deleted", async () => {
    const refused = await deleteSeason(data.seasons.football, by);
    assert.ok("error" in refused);
    assert.match(refused.error, /sporta veidi: 1/);
    assert.match(refused.error, /sastāvi: 4/);
    const created = await saveSeason(null, data.sports.football, formData({ name: "2030" }), by);
    assert.ok("ok" in created);
    assert.deepEqual(await deleteSeason(created.ok.id, by), { ok: null });
    assert.equal(await db.$count(schema.seasons, eq(schema.seasons.id, created.ok.id)), 0);
  });
});
