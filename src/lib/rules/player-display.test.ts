import assert from "node:assert/strict";
import { describe, test } from "node:test";

import { profileDetails, rosterCardDetails, rosterPhotoOrder, type ProfileRoster } from "@/lib/rules/player-display";

const roster = (
  photoId: number | null,
  season: { id: number; name: string; sortOrder: number | null },
  sportKey: string,
  team: { id: number; name: string; sort: number } = { id: 1, name: "U15", sort: 0 },
): ProfileRoster => ({ photoId, season, sportKey, team });

const football2026 = { id: 1, name: "Futbols 2026", sortOrder: 2 };
const football2025 = { id: 2, name: "Futbols 2025", sortOrder: 1 };
const futsal2026 = { id: 3, name: "Futzāls 2026/27", sortOrder: null };
const futsal2025 = { id: 4, name: "Futzāls 2025/26", sortOrder: null };

describe("team page details", () => {
  test("number and position only from the roster; photo from the roster, otherwise the main photo", () => {
    assert.deepEqual(rosterCardDetails({ number: null, position: null, photoId: null }, { photoId: 50 }), { number: null, position: null, photoId: 50 });
    assert.deepEqual(rosterCardDetails({ number: 14, position: "Aizsargs", photoId: 60 }, { photoId: 50 }), { number: 14, position: "Aizsargs", photoId: 60 });
  });
});

describe("profile details", () => {
  const current = new Set([football2026.id, futsal2026.id]);

  test("main number, position and photo, never the roster's", () => {
    const player = { number: 9, position: "Uzbrucējs", photoId: 50 };
    assert.deepEqual(profileDetails(player, [roster(60, football2026, "football")], current), { number: 9, position: "Uzbrucējs", photoId: 50 });
    assert.deepEqual(profileDetails({ number: null, position: null, photoId: null }, [], current), { number: null, position: null, photoId: null });
  });

  test("no main photo: current football, then current futsal, then past football, then past futsal", () => {
    const player = { number: null, position: null, photoId: null };
    const all = [roster(4, futsal2025, "futsal"), roster(3, football2025, "football"), roster(2, futsal2026, "futsal"), roster(1, football2026, "football")];
    assert.equal(profileDetails(player, all, current).photoId, 1);
    assert.equal(profileDetails(player, all.slice(0, 3), current).photoId, 2);
    assert.equal(profileDetails(player, all.slice(0, 2), current).photoId, 3);
    assert.equal(profileDetails(player, all.slice(0, 1), current).photoId, 4);
  });

  test("rosters without a photo are skipped", () => {
    const player = { number: null, position: null, photoId: null };
    assert.equal(profileDetails(player, [roster(null, football2026, "football"), roster(7, futsal2025, "futsal")], current).photoId, 7);
  });

  test("past seasons: filled sort_order descending first, then by name, then record number — not by typing order", () => {
    const old = { id: 10, name: "Futbols 2024", sortOrder: 1 };
    const enteredLater = { id: 11, name: "Futbols 2023", sortOrder: null };
    const newer = { id: 12, name: "Futbols 2025", sortOrder: 3 };
    const ordered = rosterPhotoOrder(
      [roster(1, enteredLater, "football"), roster(2, old, "football"), roster(3, newer, "football")],
      new Set(),
    );
    assert.deepEqual(ordered.map((item) => item.photoId), [3, 2, 1]);

    const namedOnly = rosterPhotoOrder(
      [roster(1, { id: 20, name: "Futbols 2022", sortOrder: null }, "football"), roster(2, { id: 21, name: "Futbols 2023", sortOrder: null }, "football")],
      new Set(),
    );
    assert.deepEqual(namedOnly.map((item) => item.photoId), [2, 1]);
  });

  test("two rosters of one season: team order, then team name", () => {
    const ordered = rosterPhotoOrder(
      [
        roster(1, football2025, "football", { id: 1, name: "U17", sort: 2 }),
        roster(2, football2025, "football", { id: 2, name: "U15 B", sort: 1 }),
        roster(3, football2025, "football", { id: 3, name: "U15 A", sort: 1 }),
      ],
      new Set(),
    );
    assert.deepEqual(ordered.map((item) => item.photoId), [3, 2, 1]);
  });
});
