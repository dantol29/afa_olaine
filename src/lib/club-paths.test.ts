import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { describe, test } from "node:test";

import { FOOTBALL_SPORT_KEY, FUTSAL_SPORT_KEY, playerProfilePath, staffProfilePath, teamPagePath } from "@/lib/club-paths";

describe("club addresses", () => {
  test("profiles live at /speletaji/<id> and /vadiba/<id>", () => {
    assert.equal(playerProfilePath(7), "/speletaji/7");
    assert.equal(staffProfilePath(3), "/vadiba/3");
  });

  test("a team's one address: /komanda for the main football team, ?komanda=<id> for the rest, no #team- anchor", () => {
    assert.equal(teamPagePath({ id: 1, sportKey: FOOTBALL_SPORT_KEY, isMainFootballTeam: true }), "/komanda");
    assert.equal(teamPagePath({ id: 2, sportKey: FOOTBALL_SPORT_KEY, isMainFootballTeam: false }), "/akademija?komanda=2");
    assert.equal(teamPagePath({ id: 3, sportKey: FUTSAL_SPORT_KEY, isMainFootballTeam: false }), "/futzals?komanda=3");
  });
});

// Fix 5: the hard-coded picture for one player number is gone from every place it was (team section, profile,
// sitemap), with its constant; no other code may bring such a rule back.
describe("fix 5: no rule for a single player number", () => {
  const srcDir = path.resolve(import.meta.dirname, "..");
  const sourceFiles = (dir: string): string[] => readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) return sourceFiles(full);
    return /\.(ts|tsx)$/.test(entry.name) && !entry.name.endsWith(".test.ts") ? [full] : [];
  });

  test("no player-cutouts picture, PLAYER_CUTOUTS constant or `id === 67` in the site code", () => {
    const found = sourceFiles(srcDir).filter((file) => /player-cutouts|PLAYER_CUTOUTS|\.id\s*===\s*67\b/.test(readFileSync(file, "utf8")));
    assert.deepEqual(found, []);
  });
});
