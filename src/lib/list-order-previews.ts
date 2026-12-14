import { rosterSeasonChoices } from "@/lib/admin-roster-seasons";
import { type ListRow, renumberCircle } from "@/lib/list-order";

// What the window of a list screen says a new order will do, computed in the browser with the rules the server and the
// site use.

export type SeasonCircle = {
  currentSeasonId: number | null;
  group: string;
  seasons: { id: number; name: string; sortOrder: number | null }[];
};

/** Seasons that become a draft ("melnraksts", fresher than the current one) or stop being one. */
export function draftSeasonLines(circles: readonly SeasonCircle[], orders: Readonly<Record<string, number[]>>): string[] {
  return circles.flatMap((circle) => {
    const order = orders[circle.group];
    if (!order) return [];
    const rows: ListRow[] = circle.seasons.map((season) => ({ id: season.id, place: season.sortOrder }));
    const numbers = new Map(renumberCircle(rows, [order], "season").map((change) => [change.id, change.to]));
    const after = circle.seasons.map((season) => ({ ...season, sortOrder: numbers.get(season.id) ?? season.sortOrder }));
    const drafts = (seasons: SeasonCircle["seasons"]) =>
      new Set(rosterSeasonChoices(seasons, circle.currentSeasonId).filter((season) => season.isDraft).map((season) => season.id));
    const [was, becomes] = [drafts(circle.seasons), drafts(after)];
    return circle.seasons.filter((season) => was.has(season.id) !== becomes.has(season.id))
      .map((season) => `Sezona „${season.name}” ${becomes.has(season.id) ? "kļūs par melnrakstu" : "vairs nebūs melnraksts"}.`);
  });
}
