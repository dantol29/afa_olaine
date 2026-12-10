import assert from "node:assert/strict";
import { before, describe, test } from "node:test";

import { eq } from "drizzle-orm";

import * as schema from "@/db/schema";

import { journalMark, journalSince, journalSummary } from "../../../../../test/admin-content";
import { applySchema, db, insertEvent } from "../../../../../test/db";
import { type Dataset, insertDataset } from "../../../../../test/dataset";
import { formData } from "../../../../../test/form";
import { addVenueAlias, deleteVenue, mergeVenue, planVenueMerge, saveVenue } from "./venue-writes";

// Vietas on made-up data: one place is one venue whatever the spelling, a venue in use is merged rather than
// deleted, and a merge moves games, events and variants as the admin saw them in its plan.

let data: Dataset;
const afterCommit = () => {};

before(async () => {
  await applySchema();
  data = await insertDataset(db);
});

async function newVenue(name: string): Promise<number> {
  const result = await saveVenue(null, formData({ name, address: "" }), afterCommit);
  assert.ok("ok" in result, JSON.stringify(result));
  return result.ok.id;
}

describe("venue card", () => {
  test("another spelling of an existing name is refused, with a pointer to the merge", async () => {
    const result = await saveVenue(null, formData({ name: "olaines pilsētas  stadions.", address: "" }), afterCommit);
    assert.ok("error" in result && /Apvienot ar/.test(result.error));
    const variant = await newVenue("Sporta nams");
    await addVenueAlias(variant, formData({ kind: "name", value: "Sporta nams \"Parauga\"" }), afterCommit);
    const byVariant = await saveVenue(null, formData({ name: "sporta nams parauga", address: "" }), afterCommit);
    assert.ok("error" in byVariant);
  });

  test("a venue number belongs to one venue", async () => {
    const first = await newVenue("Numura vieta A");
    const second = await newVenue("Numura vieta B");
    assert.ok("ok" in await addVenueAlias(first, formData({ kind: "external_id", sourceType: "lff", value: "77" }), afterCommit));
    const taken = await addVenueAlias(second, formData({ kind: "external_id", sourceType: "lff", value: "77" }), afterCommit);
    assert.ok("error" in taken && /citai vietai/.test(taken.error));
  });

  test("a venue in use is not deleted; an unused one is", async () => {
    const used = await deleteVenue(data.venues.stadium, afterCommit);
    assert.ok("error" in used && /spēles: 2/.test(used.error));
    assert.ok("ok" in await deleteVenue(await newVenue("Neizmantotā"), afterCommit));
  });
});

describe("a rename keeps the old name", () => {
  const variants = async (ownerId: number) => (await db.select().from(schema.venueAliases).where(eq(schema.venueAliases.ownerId, ownerId)))
    .map((row) => [row.kind, row.sourceType, row.value]);
  const rename = async (id: number, name: string) => {
    const result = await saveVenue(id, formData({ name, address: "" }), afterCommit);
    assert.ok("ok" in result, JSON.stringify(result));
  };

  test("as a name variant, in the journal as the admin's; the old name stays taken", async () => {
    const id = await newVenue("Vecais laukums");
    const mark = await journalMark();
    await rename(id, "Jaunais laukums");
    assert.deepEqual(await variants(id), [["name", null, "Vecais laukums"]]);
    assert.deepEqual(journalSummary(await journalSince(mark)), ["venues update", "venue_aliases create"]);
    assert.ok("error" in await saveVenue(null, formData({ name: "vecais laukums", address: "" }), afterCommit));
  });

  test("another spelling of the same name adds nothing; renaming back leaves no variant equal to the name", async () => {
    const id = await newVenue("Pirmais nosaukums");
    await rename(id, "pirmais nosaukums.");
    assert.deepEqual(await variants(id), []);
    await rename(id, "Otrais nosaukums");
    await rename(id, "Pirmais nosaukums");
    assert.deepEqual(await variants(id), [["name", null, "Otrais nosaukums"]]);
  });
});

describe("Apvienot ar…", () => {
  test("moves games, events and variants, adds the merged name as a variant, then deletes the merged venue", async () => {
    const duplicate = await newVenue("Olaines stadions (rezerves ieraksts)");
    const [game] = await db.select().from(schema.games).where(eq(schema.games.id, data.games.derby));
    await db.update(schema.games).set({ venueId: duplicate }).where(eq(schema.games.id, game.id));
    const event = await insertEvent({ venueId: duplicate });
    await addVenueAlias(duplicate, formData({ kind: "external_id", sourceType: "lff", value: "901" }), afterCommit);

    const plan = await planVenueMerge(duplicate, data.venues.stadium, db);
    assert.ok("ok" in plan);
    assert.deepEqual([plan.ok.games, plan.ok.events, plan.ok.aliases], [1, 1, 1]);

    const mark = await journalMark();
    const merged = await mergeVenue(duplicate, formData({ targetId: String(data.venues.stadium), version: plan.ok.version }), afterCommit);
    assert.deepEqual(merged, { ok: { targetId: data.venues.stadium } });
    const [movedGame] = await db.select().from(schema.games).where(eq(schema.games.id, game.id));
    const [movedEvent] = await db.select().from(schema.events).where(eq(schema.events.id, event.id));
    assert.deepEqual([movedGame.venueId, movedEvent.venueId], [data.venues.stadium, data.venues.stadium]);
    const aliases = await db.select().from(schema.venueAliases).where(eq(schema.venueAliases.ownerId, data.venues.stadium));
    assert.deepEqual(aliases.map((alias) => [alias.kind, alias.value]).sort(), [["external_id", "901"], ["name", "Olaines stadions (rezerves ieraksts)"]]);
    assert.equal(await db.$count(schema.venues, eq(schema.venues.id, duplicate)), 0);
    assert.deepEqual(journalSummary(await journalSince(mark)), [
      "games update", "events update", "venue_aliases update", "venue_aliases create", "venues delete",
    ]);
  });

  test("a merge whose rows changed since the plan is refused and changes nothing", async () => {
    const duplicate = await newVenue("Vēl viena vieta");
    const plan = await planVenueMerge(duplicate, data.venues.stadium, db);
    assert.ok("ok" in plan);
    await insertEvent({ venueId: duplicate });
    const refused = await mergeVenue(duplicate, formData({ targetId: String(data.venues.stadium), version: plan.ok.version }), afterCommit);
    assert.ok("error" in refused && /mainījušies/.test(refused.error));
    assert.equal(await db.$count(schema.venues, eq(schema.venues.id, duplicate)), 1);
  });

  test("a venue is not merged into itself", async () => {
    const plan = await planVenueMerge(data.venues.stadium, data.venues.stadium, db);
    assert.ok("error" in plan);
  });
});
