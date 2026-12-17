import { compareLatvian } from "@/lib/ordering";

/** The sorting of a list from its address (?sort=games&dir=reverse): the column, and whether it is turned round.
 *  An unknown column is the list's usual one. */
export function parseListSort<Column extends string>(
  query: { sort?: string; dir?: string }, columns: readonly Column[], usual: Column,
): { sort: Column; reversed: boolean } {
  const sort = columns.find((column) => column === query.sort) ?? usual;
  return { sort, reversed: query.dir === "reverse" && query.sort === sort };
}

/**
 * The rows ordered by one column. The direction is the one the column heading shows: text goes A to Z first and figures
 * largest first (`firstAscending` tells which), `reversed` turns it round. Equal rows keep their incoming order.
 */
export function sortListRows<Row>(rows: readonly Row[], get: (row: Row) => string | number, firstAscending: boolean, reversed: boolean): Row[] {
  const ascending = firstAscending !== reversed;
  return [...rows].sort((a, b) => {
    const left = get(a);
    const right = get(b);
    const order = typeof left === "string" && typeof right === "string" ? compareLatvian(left, right) : Number(left) - Number(right);
    return ascending ? order : -order;
  });
}
