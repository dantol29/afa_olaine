import assert from "node:assert/strict";
import { describe, test } from "node:test";

import { READ_PROPOSAL_KINDS } from "@/lib/admin-merge/proposal-references";
import { columnsNamed, MERGE_REFERENCES, MERGED_TABLES, type MergedTable, referenceName, schemaReferencesTo } from "@/lib/admin-merge/references";
import { PROPOSAL_KINDS } from "@/lib/sync/types";
import { MERGE_MARK_KEY } from "@/lib/write/merge-mark";

// Every reference to a record that can be merged is handled by its merge: the list of the merges (references.ts) and
// the schema's foreign keys must name the same columns, cascading ones included (a variant left behind is deleted
// with the merged record, and its source number is lost). A new column pointing at players, opponents or venues fails
// here until the merge carries it over; a column gone from the schema fails until the list drops it. The ids inside
// the JSON of the sync's proposals are not foreign keys: their reader must know every kind of proposal.

const sorted = (names: Iterable<string>) => [...names].sort();

describe("merge coverage", () => {
  for (const table of Object.keys(MERGED_TABLES) as MergedTable[]) {
    test(`every reference to ${table} in the schema is in the merge's list, and nothing else`, () => {
      const inSchema = sorted(schemaReferencesTo(MERGED_TABLES[table]).map(({ table: child, column }) => referenceName(child, column)));
      const inPlan = sorted(MERGE_REFERENCES[table].map(({ table: child, column }) => referenceName(child, column)));
      assert.deepEqual(inPlan, inSchema);
    });
  }

  test("the players' list as the schema has it today (a reminder of what a player merge moves)", () => {
    assert.deepEqual(sorted(MERGE_REFERENCES.players.map(({ table, column, handling }) => `${referenceName(table, column)} ${handling}`)), [
      "entry_rosters.player_id move", "game_events.player_id move", "game_events.second_player_id move", "game_lineups.player_id move",
      "player_aliases.player_id aliases", "staff.player_id move", "team_rosters.player_id move",
    ]);
  });

  test("the reader of proposal JSON knows every kind of the sync", () => {
    assert.deepEqual(sorted(READ_PROPOSAL_KINDS), sorted(PROPOSAL_KINDS));
  });

  test("no column is named like the merge mark, so the mark never hides a real value in the journal", () => {
    assert.deepEqual(columnsNamed(MERGE_MARK_KEY), []);
  });
});
