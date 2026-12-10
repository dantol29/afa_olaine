import assert from "node:assert/strict";
import { before, describe, test } from "node:test";

import { eq } from "drizzle-orm";

import * as schema from "@/db/schema";

import { journalMark, journalSince, journalSummary } from "../../../../../test/admin-content";
import { applySchema, db } from "../../../../../test/db";
import { type Dataset, insertDataset } from "../../../../../test/dataset";
import { formData } from "../../../../../test/form";
import { deleteSeason, deleteSport, saveSeason, saveSport } from "./sport-writes";

// The Sezonas screen: the sport's card is the one place that edits the section description, the main team and the
// current season, and the links are checked inside the write whichever way they would break. Seasons keep their
// sport. Club records are deleted only while nothing refers to them, with a message instead of a database error.

let data: Dataset;
const afterCommit = () => {};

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
  data = await insertDataset(db);
});

describe("saveSport", () => {
  test("the futsal description is saved here, sanitized, as one journaled admin update; the key never changes", async () => {
    const mark = await journalMark();
    const result = await saveSport(data.sports.futsal, futsalCard({
      key: "beach", description: "<p>Jauns <script>x()</script>teksts</p><table><tbody><tr><td>A</td></tr></tbody></table>",
    }), afterCommit);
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
    await saveSport(data.sports.futsal, futsalCard({ description: "<p></p>" }), afterCommit);
    assert.equal((await sport(data.sports.futsal)).description, null);
    const mark = await journalMark();
    assert.ok("ok" in await saveSport(data.sports.futsal, futsalCard({ description: "" }), afterCommit));
    assert.deepEqual(await journalSince(mark), []);
  });

  test("a main team of another sport, an inactive main team and a season of another sport are refused", async () => {
    const mark = await journalMark();
    assert.deepEqual(
      await saveSport(data.sports.futsal, futsalCard({ mainTeamId: String(data.teams.footballU15) }), afterCommit),
      { error: "Pamatkomandai jābūt šī sporta veida komandai." },
    );
    assert.deepEqual(
      await saveSport(data.sports.futsal, futsalCard({ currentSeasonId: String(data.seasons.football) }), afterCommit),
      { error: "Pašreizējai sezonai jābūt šī sporta veida sezonai." },
    );
    const [inactive] = await db.insert(schema.teams).values({ sportId: data.sports.futsal, name: "U19", gender: "male", isActive: false, createdAt: 1 }).returning();
    assert.deepEqual(
      await saveSport(data.sports.futsal, futsalCard({ mainTeamId: String(inactive.id) }), afterCommit),
      { error: "Pamatkomandai jābūt aktīvai komandai." },
    );
    assert.deepEqual(await journalSince(mark), [], "a refused save leaves nothing");
    assert.equal((await sport(data.sports.futsal)).mainTeamId, data.teams.futsalU15);
  });

  test("a new sport needs a key; key and name are unique", async () => {
    assert.deepEqual(await saveSport(null, formData({ name: "Pludmale" }), afterCommit), {
      error: "Atslēga ir obligāta: mazie latīņu burti, cipari un domuzīmes (piem., futsal).",
    });
    assert.deepEqual(await saveSport(null, formData({ key: "futsal", name: "Pludmale" }), afterCommit), { error: "Sporta veids ar šādu atslēgu jau ir." });
    assert.deepEqual(await saveSport(null, formData({ key: "beach", name: "Futbols" }), afterCommit), { error: "Sporta veids ar šādu nosaukumu jau ir." });
    const created = await saveSport(null, formData({ key: "beach", name: "Pludmales futbols", mainTeamId: "", currentSeasonId: "" }), afterCommit);
    assert.ok("ok" in created);
    assert.equal((await sport(created.ok.id)).key, "beach");
  });
});

describe("deleteSport", () => {
  test("a sport with seasons and teams is refused with what refers to it; an unused one is deleted", async () => {
    const refused = await deleteSport(data.sports.football, afterCommit);
    assert.ok("error" in refused);
    assert.match(refused.error, /^Sporta veidu nevar dzēst: uz to atsaucas citi ieraksti \(/);
    assert.match(refused.error, /sezonas: 1/);
    assert.match(refused.error, /komandas: 2/);
    const created = await saveSport(null, formData({ key: "tmp", name: "Pagaidu" }), afterCommit);
    assert.ok("ok" in created);
    const mark = await journalMark();
    assert.deepEqual(await deleteSport(created.ok.id, afterCommit), { ok: null });
    assert.deepEqual(journalSummary(await journalSince(mark)), ["sports delete"]);
  });
});

describe("saveSeason and deleteSeason", () => {
  test("a new season without an order gets the next one of its sport; editing may still empty it", async () => {
    const orders = async () => (await db.select().from(schema.seasons).where(eq(schema.seasons.sportId, data.sports.football)))
      .flatMap((season) => (season.sortOrder === null ? [] : [season.sortOrder]));
    const highest = Math.max(...await orders());
    const created = await saveSeason(null, data.sports.football, formData({ name: "Bez secības" }), afterCommit);
    assert.ok("ok" in created, JSON.stringify(created));
    const read = async () => (await db.select().from(schema.seasons).where(eq(schema.seasons.id, created.ok.id)))[0].sortOrder;
    assert.equal(await read(), highest + 1);
    assert.ok("ok" in await saveSeason(created.ok.id, null, formData({ name: "Bez secības", sortOrder: "" }), afterCommit));
    assert.equal(await read(), null);
    assert.ok("ok" in await deleteSeason(created.ok.id, afterCommit));
  });

  test("a season is created in its sport; its name is unique within the sport only; an edit keeps the sport", async () => {
    const created = await saveSeason(null, data.sports.football, formData({ name: "2027", sortOrder: "2027" }), afterCommit);
    assert.ok("ok" in created);
    assert.deepEqual(await saveSeason(null, data.sports.football, formData({ name: "2027" }), afterCommit), {
      error: "Šim sporta veidam jau ir sezona ar šādu nosaukumu.",
    });
    assert.ok("ok" in await saveSeason(null, data.sports.futsal, formData({ name: "2027" }), afterCommit));
    assert.ok("ok" in await saveSeason(created.ok.id, data.sports.futsal, formData({ name: "2027.", sortOrder: "" }), afterCommit));
    const [season] = await db.select().from(schema.seasons).where(eq(schema.seasons.id, created.ok.id));
    assert.deepEqual([season.sportId, season.name, season.sortOrder], [data.sports.football, "2027.", null]);
    assert.deepEqual(await saveSeason(null, data.sports.football, formData({ name: "X", sortOrder: "1.5" }), afterCommit), {
      error: "Secībai jābūt veselam skaitlim.",
    });
  });

  test("the current season and a season with rosters are refused; an unused season is deleted", async () => {
    const refused = await deleteSeason(data.seasons.football, afterCommit);
    assert.ok("error" in refused);
    assert.match(refused.error, /sporta veidi: 1/);
    assert.match(refused.error, /sastāvi: 4/);
    const created = await saveSeason(null, data.sports.football, formData({ name: "2030" }), afterCommit);
    assert.ok("ok" in created);
    assert.deepEqual(await deleteSeason(created.ok.id, afterCommit), { ok: null });
    assert.equal(await db.$count(schema.seasons, eq(schema.seasons.id, created.ok.id)), 0);
  });
});
