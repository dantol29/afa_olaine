// The order of a game's protocol lines: by their `sequence`, lines without one after the numbered ones, then by
// record number. The admin's list uses this one rule, so what is shown is what its "up / down" buttons move.

type Line = { id: number; sequence: number | null };

export function compareProtocolOrder(a: Line, b: Line): number {
  if (a.sequence !== b.sequence) {
    if (a.sequence === null) return 1;
    if (b.sequence === null) return -1;
    return a.sequence - b.sequence;
  }
  return a.id - b.id;
}
