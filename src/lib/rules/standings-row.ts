// Our row in a league table page, found by the entry's identity — its number in the source and the variants of its
// name — never by a word in the club name: a page may hold several groups, and another club with a similar name
// (another "… Olaine") can be in one of them. The LFF number of a club is shared by all its teams in a sport, so two
// of our entries in one group share it; the name tells them apart. Anything not clear-cut gives no row, and the
// caller then shows no table at all rather than a guess.
import type { entries, entryAliases } from "@/db/schema";

type Entry = typeof entries.$inferSelect;
type EntryAlias = typeof entryAliases.$inferSelect;

/** What a parsed table row must tell about its club. */
export type StandingsClub = { name: string; clubNumber: string | null };

export type EntryIdentity = Pick<Entry, "name"> & { aliases: readonly Pick<EntryAlias, "kind" | "sourceType" | "value">[] };

export type OurStandingsRow<Row> = { tableIndex: number; rowIndex: number; table: readonly Row[]; row: Row };

// "/klubi/afa-olaine-13841/?cid=…": the club's number is the last part of its slug.
const LFF_CLUB_HREF = /\/klubi\/(?:[^/?#]*-)?(\d+)\/?(?:[?#]|$)/;

/** The club number in an LFF club link, or null when the link has none. */
export function lffClubNumber(href: string | null | undefined): string | null {
  return href ? LFF_CLUB_HREF.exec(href)?.[1] ?? null : null;
}

/** Names compared as LFF writes them, ignoring case and spacing only. */
function nameKey(name: string): string {
  return name.normalize("NFKC").toLocaleLowerCase("lv").replace(/\s+/g, " ").trim();
}

export function findOurStandingsRow<Row extends StandingsClub>(
  tables: readonly (readonly Row[])[],
  entry: EntryIdentity,
  sourceType: string,
): OurStandingsRow<Row> | null {
  const names = new Set([entry.name, ...entry.aliases.filter((alias) => alias.kind === "name").map((alias) => alias.value)]
    .map(nameKey)
    .filter(Boolean));
  const numbers = new Set(entry.aliases
    .filter((alias) => alias.kind === "external_id" && alias.sourceType === sourceType)
    .map((alias) => alias.value.trim())
    .filter(Boolean));

  const byName: OurStandingsRow<Row>[] = [];
  const byNumber: OurStandingsRow<Row>[] = [];
  tables.forEach((table, tableIndex) => table.forEach((row, rowIndex) => {
    const found = { tableIndex, rowIndex, table, row };
    if (names.has(nameKey(row.name))) byName.push(found);
    if (row.clubNumber !== null && numbers.has(row.clubNumber.trim())) byNumber.push(found);
  }));

  // Number and name together are the surest sign; either alone counts only when it points at exactly one row.
  const both = byName.filter((found) => byNumber.includes(found));
  if (both.length > 0) return both.length === 1 ? both[0] : null;
  const either = [...byName, ...byNumber];
  return either.length === 1 ? either[0] : null;
}

/** Outcome of reading the table page at show time; a failed read carries no tables. */
export type StandingsRead<Row> = { ok: true; tables: readonly (readonly Row[])[] } | { ok: false };

/** The homepage table block: our table and row, or null — no link, a failed read or no row of ours all hide the
 *  block. There is no stand-in table. */
export function homeStandingsTable<Row extends StandingsClub>(
  link: { url: string } | null,
  read: StandingsRead<Row>,
  entry: EntryIdentity,
  sourceType: string,
): OurStandingsRow<Row> | null {
  if (!link || !read.ok) return null;
  return findOurStandingsRow(read.tables, entry, sourceType);
}
