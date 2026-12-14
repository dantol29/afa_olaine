import assert from "node:assert/strict";
import { describe, test } from "node:test";

import { compareRoles, mainRole, orderTeamStaff, teamRole } from "@/lib/rules/staff-role";

const headCoach = { id: 1, name: "Galvenais treneris", sortOrder: 1 };
const assistant = { id: 2, name: "Trenera palīgs", sortOrder: 2 };
const doctor = { id: 3, name: "Ārsts", sortOrder: null };
const analyst = { id: 4, name: "Analītiķis", sortOrder: null };

describe("staff roles", () => {
  test("ordered roles come first, then the rest by Latvian name", () => {
    assert.deepEqual([doctor, assistant, analyst, headCoach].sort(compareRoles).map((role) => role.id), [1, 2, 4, 3]);
  });

  test("the main role is the first of all positions; no positions give no role", () => {
    assert.equal(mainRole([{ teamId: 5, role: assistant }, { teamId: null, role: headCoach }])?.name, headCoach.name);
    assert.equal(mainRole([]), null);
  });

  test("a person shows, in each team, the role held in that team", () => {
    const positions = [{ teamId: 5, role: headCoach }, { teamId: 6, role: assistant }, { teamId: 6, role: doctor }];
    assert.equal(teamRole(positions, 5)?.name, headCoach.name);
    assert.equal(teamRole(positions, 6)?.name, assistant.name);
    assert.equal(teamRole(positions, 7), null);
  });

  test("people of a team: by role, then with a photo first, then by name", () => {
    const people = [
      { name: "Zane", role: assistant, hasPhoto: false },
      { name: "Anna", role: assistant, hasPhoto: false },
      { name: "Ēriks", role: assistant, hasPhoto: true },
      { name: "Pēteris", role: headCoach, hasPhoto: false },
    ];
    assert.deepEqual(orderTeamStaff(people).map((person) => person.name), ["Pēteris", "Ēriks", "Anna", "Zane"]);
  });
});
