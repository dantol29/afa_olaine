// The mark of a merge in the journal. Merging two records (venues, opponents, players) moves rows from the record that
// goes to the one that stays; the admin does it, so those rows are the admin's, but they are not the admin's choice
// of a value: the value is the same thing under another number. Each such row carries `merge: <number of the record
// merged away>` in its "became" snapshot (a deleted row too, whose "became" is otherwise empty), and every rule that
// reads who set a value last (solve/history.ts, the logo rule of the sync, the "who set it" line of a card) passes
// over it, as if the row had never been written: what was manual stays manual, what the sync owned stays the sync's.
// Pure: shared by the write layer and the readers of the journal.

/** The key in `after_json`; no table has a column of that name (checked by a test). */
export const MERGE_MARK_KEY = "merge";

/** The key of a deleted record's row that names the record that stayed, where its old address must lead there. */
export const MERGE_INTO_KEY = "merge_into";

/** Passed to the writer by a merge: the number of the record merged away, and `into` of the one that stays. */
export type MergeMark = { merge: number; into?: number };

/** The record a journal row's "became" snapshot says it was merged from; null for any other row. */
export function mergedFromOf(after: Record<string, unknown> | null | undefined): number | null {
  const value = after?.[MERGE_MARK_KEY];
  return typeof value === "number" ? value : null;
}
