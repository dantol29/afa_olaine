import assert from "node:assert/strict";
import { describe, test } from "node:test";

import { buildEventPreview, buildGamePreview, type GamePreviewChoices, type GamePreviewValues } from "@/lib/admin-preview";

const choices: GamePreviewChoices = {
  championships: [
    { id: 1, name: "Virslīga", isFriendly: false, logoUrl: "/logos/virsliga.png" },
    { id: 2, name: "Draudzības spēles", isFriendly: true, logoUrl: "/logos/never.png" },
  ],
  entries: [{ id: 10, name: "AFA Olaine" }],
  opponents: [{ id: 20, name: "FK Paraugs", logoUrl: "/logos/paraugs.png" }, { id: 21, name: "FK Bez Logo", logoUrl: null }],
  venues: [{ name: "Parauga stadions", address: "Parauga iela 1" }],
  clubCrest: "/hero-logo.png",
};

const emptyGame: GamePreviewValues = {
  championshipId: 0, home: { kind: "entry", id: 0 }, away: { kind: "opponent", id: 0 }, date: "", startTime: "", venue: "", status: "normal",
  homeScore: "", awayScore: "", homePenalties: "", awayPenalties: "",
};

describe("buildGamePreview", () => {
  test("shows placeholders for an empty form", () => {
    const game = buildGamePreview(emptyGame, choices);
    assert.deepEqual([game.home.name, game.away.name, game.home.initials], ["Mājinieki", "Viesi", "?"]);
    assert.deepEqual([game.day, game.month, game.year, game.time], ["--", "---", "----", "--:--"]);
    assert.deepEqual([game.venue, game.league, game.leagueLogoUrl], ["Vieta", "Draudzības spēle", null]);
  });

  test("our side wears the crest, an opponent its logo or initials", () => {
    const game = buildGamePreview({ ...emptyGame, home: { kind: "entry", id: 10 }, away: { kind: "opponent", id: 20 } }, choices);
    assert.deepEqual([game.home.logo, game.away.logo], ["/hero-logo.png", "/logos/paraugs.png"]);
    const bare = buildGamePreview({ ...emptyGame, away: { kind: "opponent", id: 21 } }, choices);
    assert.deepEqual([bare.away.logo, bare.away.initials], [undefined, "FKB"]);
  });

  test("the championship's name and logo, the date, the venue's address and a complete score", () => {
    const game = buildGamePreview({ ...emptyGame, championshipId: 1, date: "2026-11-29", startTime: "11:00", venue: "Parauga stadions ", homeScore: "2", awayScore: "0" }, choices);
    assert.deepEqual([game.league, game.leagueLogoUrl], ["Virslīga", "/logos/virsliga.png"]);
    assert.deepEqual([game.day, game.month, game.year, game.time], ["29", "NOV", "2026", "11:00"]);
    assert.deepEqual([game.venue, game.venueAddress], ["Parauga stadions", "Parauga iela 1"]);
    assert.deepEqual([game.homeScore, game.awayScore], [2, 0]);
  });

  test("a friendly names no championship and shows no logo", () => {
    const game = buildGamePreview({ ...emptyGame, championshipId: 2 }, choices);
    assert.deepEqual([game.league, game.leagueLogoUrl], ["Draudzības spēle", null]);
  });

  test("a shootout typed for both sides is shown", () => {
    const game = buildGamePreview({ ...emptyGame, homeScore: "2", awayScore: "2", homePenalties: "4", awayPenalties: "3" }, choices);
    assert.deepEqual([game.homePenalties, game.awayPenalties], [4, 3]);
  });

  test("technical and postponed are marked; a score that is not a whole number is ignored", () => {
    assert.equal(buildGamePreview({ ...emptyGame, status: "technical" }, choices).isTechnical, true);
    assert.equal(buildGamePreview({ ...emptyGame, status: "postponed" }, choices).isPostponed, true);
    const game = buildGamePreview({ ...emptyGame, homeScore: "-1" }, choices);
    assert.deepEqual([game.homeScore, game.awayScore], [null, null]);
  });
});

describe("buildEventPreview", () => {
  const teams = [{ id: 3, name: "U8 meitenes" }];

  test("shows placeholders and no teams for an empty form", () => {
    const event = buildEventPreview({ title: " ", date: "", endDate: "", startTime: "", endTime: "", location: "", address: null, teamIds: [] }, teams);
    assert.equal(event.title, "Nosaukums");
    assert.deepEqual(event.teams, []);
    assert.deepEqual([event.startTime, event.endTime], ["--:--", "--:--"]);
  });

  test("shows the chosen team and date", () => {
    const event = buildEventPreview({ title: "Lidl WU8 posms 4", date: "2026-12-06", endDate: "", startTime: "10:00", endTime: "13:00", location: "Ogre", address: "Parauga iela 1", teamIds: [3] }, teams);
    assert.deepEqual(event.teams.map((team) => team.name), ["U8 meitenes"]);
    assert.deepEqual([event.day, event.month, event.year], ["06", "DEC", "2026"]);
    assert.equal(event.address, "Parauga iela 1");
  });
});
