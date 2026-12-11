import assert from "node:assert/strict";
import { before, describe, test } from "node:test";

import { eq } from "drizzle-orm";

import * as schema from "@/db/schema";
import { type AttentionGroup, countUrgentAttention, loadAttention } from "@/lib/admin-attention";
import { loadGameCard } from "@/lib/admin-games-data";

import { insertDataset, type Dataset } from "../../test/dataset";
import { applySchema, db } from "../../test/db";
import { mockFetch, OTRA_LIGA_STANDINGS_URL, readLffFixture } from "../../test/lff";

// The home's checks of the club's data read from the database: two games of one team at once, a connection without a
// successful load, the homepage table, players older than their team, opponents without a logo.

const AT = Date.UTC(2026, 0, 1);
const HOUR = 60 * 60 * 1000;
const NOW = Date.UTC(2026, 5, 1, 12);
let data: Dataset;

before(async () => {
  await applySchema();
  data = await insertDataset(db);
});

const group = (groups: AttentionGroup[], key: string) => groups.find((candidate) => candidate.key === key);
const links = (found: AttentionGroup | undefined) => found?.items.flatMap((item) => item.links.map((link) => link.href)) ?? [];

describe("two games of one team at once", () => {
  test("is warned on Sākums, counted in the menu and shown on both games' cards", async () => {
    const [championship] = await db.insert(schema.championships).values({ seasonId: data.seasons.football, name: "Parauga kauss", createdAt: AT }).returning();
    const [cupEntry] = await db.insert(schema.entries).values({ championshipId: championship.id, name: "AFA Olaine kauss", createdAt: AT }).returning();
    await db.insert(schema.entryTeams).values({ entryId: cupEntry.id, teamId: data.teams.footballU15 });
    const [hall] = await db.insert(schema.venues).values({ name: "Parauga halle", createdAt: AT }).returning();
    const countBefore = await countUrgentAttention(NOW);
    const game = (homeEntryId: number, venueId: number) => ({
      homeEntryId, awayOpponentId: data.opponents.paraugciems, venueId, date: "2026-07-04", startTime: "11:00", createdAt: AT,
    });
    const [league] = await db.insert(schema.games).values(game(data.entries.first, data.venues.stadium)).returning();
    const [cup] = await db.insert(schema.games).values(game(cupEntry.id, hall.id)).returning();

    const found = group((await loadAttention(NOW)).warnings, "teamClash");
    assert.deepEqual(links(found), [`/admin/speles/${league.id}`, `/admin/speles/${cup.id}`]);
    assert.match(found!.items[0].text, /^U15 \(Futbols\): AFA Olaine — FK Paraugciems \(04\.07\.2026 11:00\) un AFA Olaine kauss — /);
    assert.equal(await countUrgentAttention(NOW), countBefore + 1);
    for (const id of [league.id, cup.id]) {
      const warnings = (await loadGameCard(id))!.warnings.map((warning) => warning.text);
      assert.ok(warnings.some((text) => text.startsWith("Komandai tajā pašā laikā ir vēl viena spēle: ")), warnings.join(" | "));
    }

    await db.update(schema.games).set({ status: "postponed" }).where(eq(schema.games.id, cup.id));
    assert.equal(group((await loadAttention(NOW)).warnings, "teamClash"), undefined);
    await db.delete(schema.games).where(eq(schema.games.id, cup.id));
    await db.delete(schema.games).where(eq(schema.games.id, league.id));
  });
});

describe("a connection without a successful load", () => {
  test("is warned with its entry and counted, until a successful run", async () => {
    const [source] = await db.insert(schema.sources).values({ entryId: data.entries.second, type: "lff", isEnabled: true, isScheduled: true, createdAt: AT }).returning();
    const countWith = await countUrgentAttention(NOW);
    let found = group((await loadAttention(NOW)).warnings, "stale");
    assert.deepEqual(found?.items.map((item) => item.text), ["LFF · AFA Olaine-2: vēl nav bijusi veiksmīga ielāde"]);
    assert.deepEqual(links(found), [`/admin/cempionati/pieteikums/${data.entries.second}?tab=avoti`]);

    await db.insert(schema.syncRuns).values({ sourceId: source.id, status: "success", startedAt: NOW - 72 * HOUR, createdAt: AT });
    found = group((await loadAttention(NOW)).warnings, "stale");
    assert.match(found!.items[0].text, /^LFF · AFA Olaine-2: nav veiksmīgas ielādes kopš 29\.05\.2026/);

    await db.insert(schema.syncRuns).values({ sourceId: source.id, status: "success", startedAt: NOW - HOUR, createdAt: AT });
    assert.equal(group((await loadAttention(NOW)).warnings, "stale"), undefined);
    assert.equal(await countUrgentAttention(NOW), countWith - 1);
    await db.delete(schema.syncRuns);
    await db.delete(schema.sources).where(eq(schema.sources.id, source.id));
  });
});

describe("the homepage table", () => {
  test("an unreadable table is told on Sākums only: the menu count neither includes it nor asks LFF", async (t) => {
    await db.insert(schema.entryTeams).values({ entryId: data.entries.first, teamId: data.teams.main });
    const countBefore = await countUrgentAttention(NOW);
    const [source] = await db.insert(schema.sources).values({ entryId: data.entries.first, type: "lff", createdAt: AT }).returning();
    await db.insert(schema.sourceLinks).values({ sourceId: source.id, name: "standings", url: OTRA_LIGA_STANDINGS_URL, createdAt: AT });

    const calls = mockFetch(t, new Error("network down"));
    assert.equal(await countUrgentAttention(NOW), countBefore);
    assert.equal(calls.length, 0);
    const found = group((await loadAttention(NOW)).warnings, "standings");
    assert.equal(found?.title, "Turnīra tabula mājaslapā netiek rādīta");
    assert.match(found!.items[0].text, /^Parauga līga U15: LFF lapu neizdevās nolasīt: /);
    assert.deepEqual(links(found), [
      `/admin/cempionati/pieteikums/${data.entries.first}/tabula?avots=${source.id}`, `/admin/cempionati/pieteikums/${data.entries.first}?tab=avoti`,
    ]);
    t.mock.restoreAll();

    // LFF that does not answer: the home stops waiting after its own short limit and says the table was not checked.
    let release = () => {};
    const held = new Promise<never>((_, reject) => { release = () => reject(new Error("released")); });
    held.catch(() => {});
    t.mock.method(globalThis, "fetch", () => held);
    const started = performance.now();
    const slow = (await loadAttention(NOW, 50)).warnings;
    assert.ok(performance.now() - started < 4_000);
    assert.equal(group(slow, "standings"), undefined);
    assert.match(group(slow, "standingsSlow")!.items[0].text, /^Parauga līga U15: LFF lapa neatbildēja laikā/);
    // Lets the reading left behind finish, with its timers.
    release();
    t.mock.restoreAll();

    mockFetch(t, readLffFixture("otra-liga-2026.html"));
    assert.equal(group((await loadAttention(NOW)).warnings, "standings"), undefined);
    await db.delete(schema.sourceLinks);
    await db.delete(schema.sources).where(eq(schema.sources.id, source.id));
  });
});

describe("hints", () => {
  test("a player older than the team of the current season", async () => {
    // The dataset's senior (born 1998) put into U15 of the current season; the others there are young enough.
    const [row] = await db.insert(schema.teamRosters).values({ playerId: data.players.senior, teamId: data.teams.footballU15, seasonId: data.seasons.football, createdAt: AT }).returning();
    const found = group((await loadAttention(NOW)).hints, "tooOld");
    const texts = found?.items.map((item) => item.text) ?? [];
    assert.ok(texts.includes("Mārtiņš Testiņš (21.05.1998) — Futbols U15: komandā no 2011. gada dzimušie"), texts.join(" | "));
    assert.ok(links(found).includes(`/admin/komandas/${data.teams.footballU15}?tab=sastavs`));
    assert.ok(links(found).includes(`/admin/speletaji/${data.players.senior}`));
    await db.delete(schema.teamRosters).where(eq(schema.teamRosters.id, row.id));
  });

  test("an entry of a current championship with players of a team that is not ticked", async () => {
    const [championship] = await db.insert(schema.championships).values({ seasonId: data.seasons.football, name: "Parauga ziemas turnirs", createdAt: AT }).returning();
    const [entry] = await db.insert(schema.entries).values({ championshipId: championship.id, name: "AFA Olaine", createdAt: AT }).returning();
    const [player] = await db.insert(schema.players).values({ name: "Pauls Paraugs", birthdate: "2013-02-02", status: "active", isVisible: true, createdAt: AT }).returning();
    await db.insert(schema.teamRosters).values({ playerId: player.id, teamId: data.teams.footballU15, seasonId: data.seasons.football, createdAt: AT });
    await db.insert(schema.entryRosters).values({ entryId: entry.id, playerId: player.id, createdAt: AT });
    const found = group((await loadAttention(NOW)).hints, "unlinkedTeam");
    assert.deepEqual(found?.items.map((item) => item.text), ["Parauga ziemas turnirs, AFA Olaine: U15 — 1 spēl."]);
    assert.deepEqual(links(found), [`/admin/cempionati/pieteikums/${entry.id}`]);

    await db.insert(schema.entryTeams).values({ entryId: entry.id, teamId: data.teams.footballU15 });
    assert.equal(group((await loadAttention(NOW)).hints, "unlinkedTeam"), undefined);

    await db.delete(schema.entries).where(eq(schema.entries.id, entry.id));
    await db.delete(schema.championships).where(eq(schema.championships.id, championship.id));
    await db.delete(schema.teamRosters).where(eq(schema.teamRosters.playerId, player.id));
    await db.delete(schema.players).where(eq(schema.players.id, player.id));
  });

  test("an opponent of a coming game without a logo, with that game", async () => {
    const [game] = await db.insert(schema.games).values({
      homeEntryId: data.entries.first, awayOpponentId: data.opponents.paraugciems, venueId: data.venues.stadium, date: "2026-06-20", startTime: "10:00", createdAt: AT,
    }).returning();
    const found = group((await loadAttention(NOW)).hints, "noLogo");
    assert.deepEqual(found?.items.map((item) => item.text), ["FK Paraugciems (Futbols) · 20.06.2026, AFA Olaine — FK Paraugciems"]);
    assert.deepEqual(links(found), [`/admin/pretinieki/${data.opponents.paraugciems}`]);

    // A game a source listed also links to its page there, in its own tab.
    const [source] = await db.insert(schema.sources).values({ entryId: data.entries.first, type: "viola", isEnabled: false, createdAt: AT }).returning();
    const [link] = await db.insert(schema.gameSources).values({ gameId: game.id, sourceId: source.id, url: "https://turnirs.example/kalendars/5/", lastSeenAt: AT, createdAt: AT }).returning();
    assert.deepEqual(group((await loadAttention(NOW)).hints, "noLogo")?.items[0].links[0], { label: "Spēle Viola lapā", href: "https://turnirs.example/kalendars/5/", external: true });
    await db.delete(schema.gameSources).where(eq(schema.gameSources.id, link.id));
    await db.delete(schema.sources).where(eq(schema.sources.id, source.id));
    await db.delete(schema.games).where(eq(schema.games.id, game.id));
  });
});
