// The arithmetic of a manual order (the arrows of the admin's lists). Import-free: the server numbers rows with it and
// the browser uses the same to say in its window what a new order will do.
//
// A "circle" is the set of rows numbered together: the seasons of a sport, all teams,
// all club pages. A "group" is what the screen shows as one list: usually the whole circle, for teams one sport of it.

export type ListRow = { id: number; place: number | null };
export type PlaceChange = { id: number; from: number | null; to: number };

/**
 * How the rows of a circle are numbered. "season": larger is fresher, so the top row gets the largest number; the
 * sport's own numbers are kept when they are filled and differ, because season numbers of two sports are compared with
 * each other on admin screens.
 */
export type Numbering = "fromOne" | "fromZero" | "season";

/** "The places stay, the rows change": the slots the group's rows held are filled with them in their new order. */
export function reorderScope(scope: readonly number[], group: readonly number[]): number[] {
  const moved = new Set(group);
  const queue = group.filter((id) => scope.includes(id));
  return scope.map((id) => (moved.has(id) ? queue.shift()! : id));
}

/** The rows whose number is not the one of their new position. */
export function renumber(order: readonly number[], current: ReadonlyMap<number, number | null>, numbers: readonly number[]): PlaceChange[] {
  return order.flatMap((id, index) => {
    const from = current.get(id) ?? null;
    return from === numbers[index] ? [] : [{ id, from, to: numbers[index] }];
  });
}

function numbersFor(numbering: Numbering, rows: readonly ListRow[]): number[] {
  if (numbering !== "season") return rows.map((_, index) => index + (numbering === "fromOne" ? 1 : 0));
  const filled = rows.flatMap((row) => (row.place === null ? [] : [row.place]));
  if (filled.length === rows.length && new Set(filled).size === rows.length) return filled.sort((a, b) => b - a);
  return rows.map((_, index) => rows.length - index);
}

/** What to write in one circle given the new orders of its groups; nothing when its order is the one it has. */
export function renumberCircle(rows: readonly ListRow[], groups: readonly (readonly number[])[], numbering: Numbering): PlaceChange[] {
  const scope = rows.map((row) => row.id);
  const order = groups.reduce<number[]>((ids, group) => reorderScope(ids, group), scope);
  if (order.join() === scope.join()) return [];
  return renumber(order, new Map(rows.map((row) => [row.id, row.place])), numbersFor(numbering, rows));
}

// How the arrows of a list screen are sent.

/** Followed by the group's name; the value is the group's record numbers, comma-separated, in the shown order. */
export const GROUP_ORDER_PREFIX = "order:";
/** The field of a row of a list screen that says where it stands; its value is the place as shown (1, 2, 3…). */
export const PLACE_FIELD = "place";
