import assert from "node:assert/strict";
import { test } from "node:test";

import { playerSiteText, playerTeamPages, type PlayerSiteTeam } from "./player-site";

const team = (name: string, sportKey: string, over: Partial<PlayerSiteTeam> = {}) => ({ name, sportKey, isMain: false, isActive: true, ...over });

test("each team goes to its page; an inactive team to none", () => {
  const teams = [team("2. liga", "football", { isMain: true }), team("U15", "football"), team("U14", "football"), team("1. liga", "futsal"), team("U9", "football", { isActive: false })];
  assert.deepEqual(playerTeamPages(teams), ["Komanda", "Akadēmija (U15, U14)", "Futzāls (1. liga)"]);
});

test("hidden beats everything, a former player has only a profile, «nav no kluba» is shown like «aktīvs»", () => {
  assert.match(playerSiteText(["Komanda"], "active", false), /nav redzams nekur/);
  assert.match(playerSiteText(["Komanda"], "former", true), /tikai profils.*«bijušais»/);
  assert.match(playerSiteText([], "active", true), /tikai profils.*nav neviena sastāvā/);
  assert.equal(playerSiteText(["Komanda"], "external", true), "Mājaslapā: profils un lapa Komanda.");
});
