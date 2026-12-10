import assert from "node:assert/strict";
import { before, describe, test } from "node:test";

import { eq } from "drizzle-orm";

import * as schema from "@/db/schema";
import { championshipHasGames, loadMoveChoices } from "@/lib/admin-sports-data";

import { journalMark, journalSince, journalSummary } from "../../../../../test/admin-content";
import { applySchema, db } from "../../../../../test/db";
import { type Dataset, insertDataset } from "../../../../../test/dataset";
import { formData } from "../../../../../test/form";
import { deleteChampionship, saveChampionship } from "./championship-writes";
import { addEntryAlias, createEntry, deleteEntry, moveEntry, saveEntry } from "./entry-writes";
import { createSource, deleteSource, saveSource } from "./source-writes";

// Championships, entries and connections on made-up data: the dataset's league has two of our entries with games;
// new entries and championships are created here. Refusals are Latvian messages, never database errors.

let data: Dataset;
const afterCommit = () => {};

before(async () => {
  await applySchema();
  data = await insertDataset(db);
});

const CHAMPIONSHIP_FIELDS = { name: "Parauga kauss", seasonId: "", playersPerSide: "7", periods: "2", periodMinutes: "25", sortOrder: "", isCurrent: "on" };

async function newChampionship(fields: Record<string, string> = {}): Promise<number> {
  const result = await saveChampionship(null, formData({ ...CHAMPIONSHIP_FIELDS, seasonId: String(data.seasons.football), ...fields }), afterCommit);
  assert.ok("ok" in result, JSON.stringify(result));
  return result.ok.id;
}

async function newEntry(championshipId: number, name: string): Promise<number> {
  const result = await createEntry(championshipId, formData({ name }), afterCommit);
  assert.ok("ok" in result, JSON.stringify(result));
  return result.ok.id;
}

describe("championship card", () => {
  test("periods and minutes come as a pair, the format from the four buttons", async () => {
    const half = await saveChampionship(null, formData({ ...CHAMPIONSHIP_FIELDS, seasonId: String(data.seasons.football), periodMinutes: "" }), afterCommit);
    assert.ok("error" in half && /puslaiku/.test(half.error));
    const format = await saveChampionship(null, formData({ ...CHAMPIONSHIP_FIELDS, seasonId: String(data.seasons.football), playersPerSide: "6" }), afterCommit);
    assert.ok("error" in format);
  });

  test("the name is unique within the season", async () => {
    await newChampionship({ name: "Rudens turnīrs" });
    const again = await saveChampionship(null, formData({ ...CHAMPIONSHIP_FIELDS, seasonId: String(data.seasons.football), name: "rudens  turnīrs" }), afterCommit);
    assert.ok("error" in again && /jau ir čempionāts/.test(again.error));
  });

  test("a championship with games keeps its season; one without may change it", async () => {
    assert.equal(await championshipHasGames(db, data.championships.league), true);
    const [league] = await db.select().from(schema.championships).where(eq(schema.championships.id, data.championships.league));
    const refused = await saveChampionship(league.id, formData({ ...CHAMPIONSHIP_FIELDS, name: league.name, seasonId: String(data.seasons.futsal) }), afterCommit);
    assert.ok("error" in refused && /sezonu mainīt nevar/.test(refused.error));

    const fresh = await newChampionship({ name: "Pārceļamais" });
    const moved = await saveChampionship(fresh, formData({ ...CHAMPIONSHIP_FIELDS, name: "Pārceļamais", seasonId: String(data.seasons.futsal) }), afterCommit);
    assert.ok("ok" in moved);
  });

  test("a championship with entries is not deleted; an empty one is", async () => {
    const refused = await deleteChampionship(data.championships.league, afterCommit);
    assert.ok("error" in refused && /pieteikumi: 2/.test(refused.error));
    const empty = await newChampionship({ name: "Tukšais" });
    assert.ok("ok" in await deleteChampionship(empty, afterCommit));
  });
});

describe("entry card", () => {
  test("linked teams are written as links, each in the journal; another sport's team is allowed", async () => {
    const entryId = await newEntry(data.championships.league, "AFA Olaine-7");
    const mark = await journalMark();
    const saved = await saveEntry(entryId, formData({ name: "AFA Olaine-7", teamIds: [String(data.teams.footballU15), String(data.teams.futsalU15)] }), afterCommit);
    assert.ok("ok" in saved);
    assert.deepEqual(journalSummary(await journalSince(mark)), ["entry_teams create", "entry_teams create"]);
    await saveEntry(entryId, formData({ name: "AFA Olaine-7", teamIds: [String(data.teams.footballU15)] }), afterCommit);
    const links = await db.select().from(schema.entryTeams).where(eq(schema.entryTeams.entryId, entryId));
    assert.deepEqual(links.map((link) => link.teamId), [data.teams.footballU15]);
  });

  test("names and numbers are unique within the championship, not across championships", async () => {
    const taken = await createEntry(data.championships.league, formData({ name: "afa olaine" }), afterCommit);
    assert.ok("error" in taken && /jau ir pieteikums/.test(taken.error));
    assert.ok("ok" in await addEntryAlias(data.entries.first, formData({ kind: "external_id", sourceType: "lff", value: "555" }), afterCommit));
    const sameNumber = await addEntryAlias(data.entries.second, formData({ kind: "external_id", sourceType: "lff", value: "555" }), afterCommit);
    assert.ok("error" in sameNumber);
    const variantAsName = await addEntryAlias(data.entries.second, formData({ kind: "name", value: "AFA Olaine" }), afterCommit);
    assert.ok("error" in variantAsName);
    // Our club has one LFF number for all championships of a sport.
    const other = await newChampionship({ name: "Cits čempionāts" });
    const otherEntry = await newEntry(other, "AFA Olaine");
    assert.ok("ok" in await addEntryAlias(otherEntry, formData({ kind: "external_id", sourceType: "lff", value: "555" }), afterCommit));
  });

  test("an entry with games is not moved; one without is, if its name is free in the target", async () => {
    const target = await newChampionship({ name: "Mērķis" });
    const refused = await moveEntry(data.entries.first, formData({ championshipId: String(target) }), afterCommit);
    assert.ok("error" in refused && /ir spēles/.test(refused.error));

    const entryId = await newEntry(data.championships.league, "Pārceļamā komanda");
    await newEntry(target, "Pārceļamā komanda");
    const clash = await moveEntry(entryId, formData({ championshipId: String(target) }), afterCommit);
    assert.ok("error" in clash);

    const free = await newChampionship({ name: "Brīvais" });
    assert.ok("ok" in await moveEntry(entryId, formData({ championshipId: String(free) }), afterCommit));
    const [moved] = await db.select().from(schema.entries).where(eq(schema.entries.id, entryId));
    assert.equal(moved.championshipId, free);
  });

  test("an entry moves only within its sport", async () => {
    const entryId = await newEntry(data.championships.league, "Futbola pieteikums");
    const indoor = await newChampionship({ name: "Telpu kauss", seasonId: String(data.seasons.futsal) });
    const outdoor = await newChampionship({ name: "Laukuma kauss" });
    const choices = (await loadMoveChoices(data.championships.league, data.sports.football)).map((choice) => choice.id);
    assert.ok(choices.includes(outdoor));
    assert.ok(!choices.includes(indoor) && !choices.includes(data.championships.league));
    const refused = await moveEntry(entryId, formData({ championshipId: String(indoor) }), afterCommit);
    assert.ok("error" in refused && /cita sporta veida/.test(refused.error), JSON.stringify(refused));
  });

  test("an entry with games is not deleted; one whose connection has run is not either", async () => {
    const withGames = await deleteEntry(data.entries.first, afterCommit);
    assert.ok("error" in withGames && /spēles/.test(withGames.error));

    const entryId = await newEntry(data.championships.league, "Dzēšamais");
    const source = await createSource(entryId, formData({ type: "lff", "link:team": "https://example.com/komanda", isScheduled: "on" }), afterCommit);
    assert.ok("ok" in source);
    await db.insert(schema.syncRuns).values({ sourceId: source.ok.id, status: "success", startedAt: Date.now(), createdAt: Date.now() });
    const ran = await deleteEntry(entryId, afterCommit);
    assert.ok("error" in ran && /noņemiet avotam «Ielādēt automātiski»/.test(ran.error));
    const kept = await deleteSource(source.ok.id, afterCommit);
    assert.ok("error" in kept && /noņemiet «Ielādēt automātiski», vēsture paliek/.test(kept.error));

    const clean = await newEntry(data.championships.league, "Tīrais");
    const cleanSource = await createSource(clean, formData({ type: "viola", "link:tournament": "https://example.com/turnirs" }), afterCommit);
    assert.ok("ok" in cleanSource);
    const mark = await journalMark();
    assert.ok("ok" in await deleteEntry(clean, afterCommit));
    assert.deepEqual(journalSummary(await journalSince(mark)), ["source_links delete", "sources delete", "entries delete"]);
  });
});

describe("connections", () => {
  test("LFF needs its team page; the table link is optional and can be removed; the type stays", async () => {
    const entryId = await newEntry(data.championships.league, "Avotu pieteikums");
    const missing = await createSource(entryId, formData({ type: "lff", "link:standings": "https://example.com/tabula" }), afterCommit);
    assert.ok("error" in missing && /Komandas lapa/.test(missing.error));
    const badUrl = await createSource(entryId, formData({ type: "lff", "link:team": "lff.lv/komanda" }), afterCommit);
    assert.ok("error" in badUrl);

    const created = await createSource(entryId, formData({ type: "lff", "link:team": "https://example.com/a", "link:standings": "https://example.com/t" }), afterCommit);
    assert.ok("ok" in created);
    const [source] = await db.select().from(schema.sources).where(eq(schema.sources.id, created.ok.id));
    assert.deepEqual([source.isEnabled, source.isScheduled], [true, false], "a new connection may write but no run reads it by itself");

    const saved = await saveSource(created.ok.id, formData({ type: "viola", "link:team": "https://example.com/b", isScheduled: "on" }), afterCommit);
    assert.ok("ok" in saved);
    const [after] = await db.select().from(schema.sources).where(eq(schema.sources.id, created.ok.id));
    assert.deepEqual([after.type, after.isEnabled, after.isScheduled], ["lff", true, true]);
    const links = await db.select().from(schema.sourceLinks).where(eq(schema.sourceLinks.sourceId, created.ok.id));
    assert.deepEqual(links.map((link) => [link.name, link.url]), [["team", "https://example.com/b"]]);
  });

  test("taken off the schedule, its open questions and suggestions are closed as outdated; saving it again closes nothing", async () => {
    const entryId = await newEntry(data.championships.league, "Jautājumu pieteikums");
    const form = (scheduled: boolean) => formData({ type: "lff", "link:team": "https://example.com/a", ...(scheduled ? { isScheduled: "on" } : {}) });
    const created = await createSource(entryId, form(true), afterCommit);
    assert.ok("ok" in created);
    const sourceId = created.ok.id;
    const ask = (subjectKey: string, status: "open" | "rejected" = "open", kind: "unknown_venue" | "reread" = "unknown_venue") =>
      db.insert(schema.syncProposals).values({ sourceId, kind, subjectKey, status, message: "?", lastSeenAt: 1, createdAt: 1 });
    await ask("venue:a");
    await ask("venue:b", "rejected");
    await ask("game:1:reread", "open", "reread");
    const statuses = async () => (await db.select().from(schema.syncProposals).where(eq(schema.syncProposals.sourceId, sourceId)))
      .map((row) => [row.subjectKey, row.status]).sort();

    const kept = await saveSource(sourceId, form(true), afterCommit);
    assert.ok("ok" in kept && kept.ok.closed === 0);
    const off = await saveSource(sourceId, form(false), afterCommit);
    assert.ok("ok" in off && off.ok.closed === 1);
    assert.deepEqual(await statuses(), [["game:1:reread", "open"], ["venue:a", "outdated"], ["venue:b", "rejected"]]);

    // Questions of a later save by hand stay, however often the unscheduled connection is saved.
    await ask("venue:c");
    const again = await saveSource(sourceId, form(false), afterCommit);
    assert.ok("ok" in again && again.ok.closed === 0);
    assert.deepEqual((await statuses()).at(-1), ["venue:c", "open"]);
  });

  test("while a run is going the connection stays on the schedule and its questions stay open; afterwards it is taken off", async () => {
    const entryId = await newEntry(data.championships.league, "Ielādes laikā");
    const form = (scheduled: boolean) => formData({ type: "lff", "link:team": "https://example.com/a", ...(scheduled ? { isScheduled: "on" } : {}) });
    const created = await createSource(entryId, form(true), afterCommit);
    assert.ok("ok" in created);
    const sourceId = created.ok.id;
    await db.insert(schema.syncProposals).values({ sourceId, kind: "unknown_venue", subjectKey: "venue:x", message: "?", lastSeenAt: 1, createdAt: 1 });
    const [run] = await db.insert(schema.syncRuns).values({ status: "running", startedAt: Date.now(), createdAt: Date.now() }).returning();
    const state = async () => [
      (await db.select().from(schema.sources).where(eq(schema.sources.id, sourceId)))[0].isScheduled,
      (await db.select().from(schema.syncProposals).where(eq(schema.syncProposals.sourceId, sourceId)))[0].status,
    ];

    const refused = await saveSource(sourceId, form(false), afterCommit);
    assert.ok("error" in refused);
    assert.match(refused.error, /^Pašlaik notiek ielāde \(kopš .*«Ielādēt automātiski» varēs noņemt, kad tā beigsies\.$/);
    assert.deepEqual(await state(), [true, "open"]);
    assert.ok("ok" in await saveSource(sourceId, form(true), afterCommit), "other saves go through during a run");

    await db.update(schema.syncRuns).set({ status: "success", finishedAt: Date.now() }).where(eq(schema.syncRuns.id, run.id));
    assert.ok("ok" in await saveSource(sourceId, form(false), afterCommit));
    assert.deepEqual(await state(), [false, "outdated"]);
  });
});
