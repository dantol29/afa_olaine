# Invented pages for the source parsers

Every page here is made up: clubs, people, numbers and venues are fictional. The markup copies the shape of the real
LFF pages (team page tabs, game protocol header, game feed and lineups table) with the unneeded parts left out.

Because they are invented, a page for a case that real pages do not show (technical loss, postponed game, an empty
list) only checks that the parser reports what it does not know instead of guessing; it does not show how LFF draws it.

`lff/team-*.html` are team pages (stage 5001, club 1001), `lff/competition-page.html` is a tournament page,
`lff/protocol-*.html` are game protocols (stage 5001 unless the name says otherwise, e.g. the futsal page is 5002).
The tests read them through `test/sync-fixtures.ts`.

## Viola (`viola/`)

Viola has two sources, so there are two kinds of files. The game pages copy the markup of a Viola game page (teams
with `?season=` links, result table with the "when and where" row, goals and cards table); the team is season 9, home
team 7, away team 8. The calendar page has no game rows: its table is filled from a JSON answer
(`/rmodel.php?action=mytable&name=calendar`, with `total`, `shown`, `fields` and `items`), so `calendar-*.json` copy
that answer, not a page.

- `game-played.html`: goals with and without an assist, a yellow card (`yellowpenalty`) and a red card (`redpenalty`).
- `game-future.html`: no score row and no goals table. `game-other-season.html`: team links of another season.
- `game-unknown-event.html`, `game-odd-rows.html`, `game-no-time-no-venue.html`, `game-score-mismatch.html`,
  `game-bad-date.html`: values the parser reports instead of guessing.
- `calendar-full.json` (ended and not ended games), `calendar-empty.json` (states total 0; still not «no games»),
  `calendar-empty-unconfirmed.json` (empty but no total), `calendar-odd-rows.json` (repeated, short, undated and
  clubless rows, a wrong total), `calendar-other-season.json` (a row that names season 8; the real answer has no such
  field, so the check only fires if the site adds one), `calendar-unknown-shape.json` (other field names).

## Pipeline pages (`test/sync-pages.ts`)

The pipeline tests (`src/lib/sync/pipeline*.test.ts`) build their LFF pages with `test/sync-pages.ts` instead of
keeping a file per case: a team page (roster tab, games tab, paging block) and a protocol page (header, referees,
game feed) with the same markup as the files here. Each scenario changes one value (a time, a score, an author of a
goal, a missing game) of the same invented pages of two of our entries, Black and Orange (stage 5003, clubs 1003 and
1004, as in `test/sync-builders.ts`), whose shared game has one `data-id` in both lists.
