import assert from "node:assert/strict";
import { test } from "node:test";

import { toCsv, type CsvColumn } from "./csv";
import { PLAYER_GAME_COLUMNS } from "./season-stats-export";

const COLUMNS: readonly CsvColumn<[string, number | null]>[] = [
  { header: "Vārds", value: ([name]) => name },
  { header: "Minūtes", value: ([, minutes]) => minutes },
];

test("a Latvian spreadsheet reads it: mark, semicolons, quoting, unknown empty, no formulas", () => {
  assert.equal(
    toCsv(COLUMNS, [["Žanis; \"Ātrais\"", 0], ["=1+1", null]]),
    "\uFEFFVārds;Minūtes\r\n\"Žanis; \"\"Ātrais\"\"\";0\r\n'=1+1;\r\n",
  );
});

test("an away game's goals are written ours first", () => {
  const row = {
    gameId: 1, date: "2026-12-12", opponent: "Parauga komanda", atHome: false, score: "1:3", role: "starter" as const,
    sentOff: false, onMinute: null, offMinute: null, minutes: null, goals: 1, yellow: 0, red: 0,
  };
  assert.equal(toCsv(PLAYER_GAME_COLUMNS, [row]).split("\r\n")[1], "2026-12-12;Parauga komanda;izbraukumā;3;1;U;No sākuma;;1;0;0");
});
