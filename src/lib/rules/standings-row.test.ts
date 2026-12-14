import assert from "node:assert/strict";
import { describe, test } from "node:test";

import { homeStandingsLink } from "@/lib/rules/home-championship";
import { findOurStandingsRow, homeStandingsTable, lffClubNumber, type EntryIdentity, type StandingsClub } from "@/lib/rules/standings-row";

type Row = StandingsClub & { pos: number };
const row = (pos: number, name: string, clubNumber: string | null): Row => ({ pos, name, clubNumber });

// Two groups on one LFF page: ours in one, a different "… Olaine" club in the other.
const groupWithFk = [row(1, "FK Rīgas Vilki", "501"), row(2, "FK Olaine", "777"), row(3, "SK Upe", "502")];
const groupWithUs = [row(1, "JFC Mežs", "503"), row(2, "AFA Olaine", "13841"), row(3, "FK Lauki", "504")];

const ourEntry: EntryIdentity = {
  name: "AFA Olaine",
  aliases: [{ kind: "external_id", sourceType: "lff", value: "13841" }],
};

const picked = (found: ReturnType<typeof findOurStandingsRow<Row>>) =>
  found && { tableIndex: found.tableIndex, team: found.row.name };

// Правка 4: our row by the entry's number and name variants, never by the word "Olaine".
describe("our row of a league table (fix 4)", () => {
  test("two groups with AFA Olaine and FK Olaine: the right table and row, in either order", () => {
    assert.deepEqual(picked(findOurStandingsRow([groupWithFk, groupWithUs], ourEntry, "lff")), { tableIndex: 1, team: "AFA Olaine" });
    assert.deepEqual(picked(findOurStandingsRow([groupWithUs, groupWithFk], ourEntry, "lff")), { tableIndex: 0, team: "AFA Olaine" });
  });

  test("by number alone when the source spells the name differently", () => {
    const renamed = [row(1, "JFC Mežs", "503"), row(2, "Akadēmija Olaine", "13841")];
    assert.deepEqual(picked(findOurStandingsRow([groupWithFk, renamed], ourEntry, "lff")), { tableIndex: 1, team: "Akadēmija Olaine" });
  });

  test("by a name variant alone when the table gives no club numbers", () => {
    const entry: EntryIdentity = { name: "AFA Olaine U15", aliases: [{ kind: "name", sourceType: null, value: "AFA  olaine" }] };
    const noNumbers = [row(1, "FK Olaine", null), row(2, "AFA Olaine", null)];
    assert.deepEqual(picked(findOurStandingsRow([noNumbers], entry, "lff")), { tableIndex: 0, team: "AFA Olaine" });
  });

  test("two of our entries in one group share the club number: the name tells them apart", () => {
    const youth = [row(1, "AFA Olaine Black", "13841"), row(2, "AFA Olaine Orange", "13841"), row(3, "FK Lauki", "504")];
    const orange: EntryIdentity = { name: "AFA Olaine Orange", aliases: ourEntry.aliases };
    assert.deepEqual(picked(findOurStandingsRow([youth], orange, "lff")), { tableIndex: 0, team: "AFA Olaine Orange" });
  });

  test("a shared number without a matching name is not a guess: no row", () => {
    const youth = [row(1, "AFA Olaine-1", "13841"), row(2, "AFA Olaine-2", "13841")];
    assert.equal(findOurStandingsRow([youth], { name: "AFA Olaine Black", aliases: ourEntry.aliases }, "lff"), null);
  });

  test("a name and a number pointing at different rows: no row", () => {
    const confusing = [row(1, "AFA Olaine", "900"), row(2, "Kāds Cits", "13841")];
    assert.equal(findOurStandingsRow([confusing], ourEntry, "lff"), null);
  });

  test("a number of another source type is not ours", () => {
    const entry: EntryIdentity = { name: "Mūsu komanda", aliases: [{ kind: "external_id", sourceType: "viola", value: "13841" }] };
    assert.equal(findOurStandingsRow([groupWithUs], entry, "lff"), null);
  });

  test("not in any table: no row, and no other group's table instead", () => {
    assert.equal(findOurStandingsRow([groupWithFk], ourEntry, "lff"), null);
    assert.equal(findOurStandingsRow([], ourEntry, "lff"), null);
  });

  test("the club number comes from the LFF club link", () => {
    assert.equal(lffClubNumber("/klubi/afa-olaine-13841/?cid=23536781"), "13841");
    assert.equal(lffClubNumber("https://lff.lv/klubi/fk-liepaja-2-lfs-38975/"), "38975");
    assert.equal(lffClubNumber("/klubi/afa-olaine/"), null);
    assert.equal(lffClubNumber(null), null);
  });

  test("the homepage block: no link or a failed read hides it, with no stand-in table", () => {
    const link = { url: "https://example.test/standings" };
    const read = { ok: true as const, tables: [groupWithFk, groupWithUs] };
    assert.deepEqual(picked(homeStandingsTable(link, read, ourEntry, "lff")), { tableIndex: 1, team: "AFA Olaine" });
    assert.equal(homeStandingsTable(null, read, ourEntry, "lff"), null);
    assert.equal(homeStandingsTable(link, { ok: false }, ourEntry, "lff"), null);
    assert.equal(homeStandingsTable(link, { ok: true, tables: [groupWithFk] }, ourEntry, "lff"), null);
  });

  describe("which table the homepage reads", () => {
    const entries = [{ id: 11, championshipId: 1 }, { id: 12, championshipId: 1 }, { id: 13, championshipId: 1 }];
    const entryTeams = [{ entryId: 11, teamId: 5 }, { entryId: 12, teamId: 5 }, { entryId: 13, teamId: 6 }];
    const base = { championshipId: 1, mainTeamId: 5, entries, entryTeams };

    test("no 'standings' link: no table", () => {
      const sources = [{ id: 21, entryId: 11 }];
      const sourceLinks = [{ sourceId: 21, name: "team", url: "https://example.test/team" }];
      assert.equal(homeStandingsLink({ ...base, sources, sourceLinks }), null);
    });

    test("the first entry of the main team by number; inside it the first source by number", () => {
      const sources = [{ id: 32, entryId: 12 }, { id: 31, entryId: 12 }, { id: 40, entryId: 13 }, { id: 22, entryId: 11 }];
      const sourceLinks = [
        { sourceId: 40, name: "standings", url: "https://example.test/other-team" },
        { sourceId: 32, name: "standings", url: "https://example.test/b" },
        { sourceId: 31, name: "standings", url: "https://example.test/a" },
        { sourceId: 22, name: "team", url: "https://example.test/team-only" },
      ];
      // Entry 11 has no table link, entry 13 is another team's: entry 12, source 31.
      assert.deepEqual(homeStandingsLink({ ...base, sources, sourceLinks }), { entryId: 12, url: "https://example.test/a" });
    });
  });
});
