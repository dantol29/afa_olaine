import assert from "node:assert/strict";
import { before, describe, test } from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { load } from "cheerio";
import { eq } from "drizzle-orm";

import * as schema from "@/db/schema";
import { loadSportOptions, loadTeamCard } from "@/lib/admin-club-data";

import { applySchema, db, TEST_ADMIN_ID, insertTestAdmin } from "../../../../../../test/db";
import { type Dataset, insertDataset } from "../../../../../../test/dataset";
import { formData } from "../../../../../../test/form";
import { saveTeam } from "../team-writes";
import { TeamForm } from "./team-form";

// The sport of a team with rosters or entries cannot change, so its form closes the choice and still sends the sport.

let data: Dataset;
const by = { userId: TEST_ADMIN_ID, afterCommit: () => {} };

before(async () => {
  await applySchema();
  await insertTestAdmin();
  data = await insertDataset(db);
});

async function newTeam(name: string) {
  const [row] = await db.insert(schema.teams).values({ name, sportId: data.sports.football, gender: "male", sort: 90, createdAt: 0 }).returning();
  return row.id;
}

/** The card as the browser would send it after the admin changes the name and picks `sportId` where the list is open. */
async function submit(teamId: number, sportId: number) {
  const team = (await loadTeamCard(teamId))!;
  const $ = load(renderToStaticMarkup(createElement(TeamForm, { mode: "edit", team, sportOptions: await loadSportOptions() })));
  const isOpen = $("select:not([disabled])[name=sportId]").length === 1;
  const sent = isOpen ? String(sportId) : $("input[type=hidden][name=sportId]").attr("value")!;
  const result = await saveTeam(teamId, formData({ name: `${team.name} A`, sportId: sent, gender: team.gender, isActive: "on" }), by);
  const [saved] = await db.select().from(schema.teams).where(eq(schema.teams.id, teamId));
  return { isOpen, result, saved, text: $.text() };
}

describe("the sport choice of a team's card", () => {
  test("a team with a roster keeps its sport and its new name is saved", async () => {
    const teamId = await newTeam("Ar sastāvu");
    const [season] = await db.select().from(schema.seasons).where(eq(schema.seasons.sportId, data.sports.football));
    await db.insert(schema.teamRosters).values({ teamId, playerId: data.players.namesakeOlder, seasonId: season.id, createdAt: 0 });
    const { isOpen, result, saved, text } = await submit(teamId, data.sports.futsal);
    assert.equal(isOpen, false);
    assert.ok("ok" in result);
    assert.deepEqual([saved.name, saved.sportId], ["Ar sastāvu A", data.sports.football]);
    assert.match(text, /sastāvi, tāpēc sporta veidu mainīt nevar/);
  });

  test("so does a team that only has an entry", async () => {
    const teamId = await newTeam("Ar pieteikumu");
    const [entry] = await db.select().from(schema.entries).limit(1);
    await db.insert(schema.entryTeams).values({ entryId: entry.id, teamId });
    const { isOpen, result, saved, text } = await submit(teamId, data.sports.futsal);
    assert.equal(isOpen, false);
    assert.ok("ok" in result);
    assert.equal(saved.sportId, data.sports.football);
    assert.match(text, /pieteikumiem, tāpēc sporta veidu mainīt nevar/);
  });

  test("a team with neither may change its sport", async () => {
    const teamId = await newTeam("Tukša");
    const { isOpen, result, saved } = await submit(teamId, data.sports.futsal);
    assert.equal(isOpen, true);
    assert.ok("ok" in result);
    assert.equal(saved.sportId, data.sports.futsal);
  });
});
