// The order of a game's protocol lines: by their `sequence`, lines without one after the numbered ones, then by
// record number. The admin's list and its "up / down" buttons both use this one rule, so what is shown is what moves.

type Line = { id: number; sequence: number | null };

export function compareProtocolOrder(a: Line, b: Line): number {
  if (a.sequence !== b.sequence) {
    if (a.sequence === null) return 1;
    if (b.sequence === null) return -1;
    return a.sequence - b.sequence;
  }
  return a.id - b.id;
}

/** The line ids in shown order after the line `id` moved one place up or down (unchanged at either end). */
export function movedOrder(lines: readonly Line[], id: number, direction: "up" | "down"): number[] {
  const ids = [...lines].sort(compareProtocolOrder).map((line) => line.id);
  const index = ids.indexOf(id);
  const target = direction === "up" ? index - 1 : index + 1;
  if (index < 0 || target < 0 || target >= ids.length) return ids;
  [ids[index], ids[target]] = [ids[target], ids[index]];
  return ids;
}
