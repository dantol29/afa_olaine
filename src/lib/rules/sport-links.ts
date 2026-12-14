// What a sport may point at. The main team must be a team of this sport that is still active; the current season
// must be a season of this sport. Either may be empty while the sport is being prepared. The rule is checked whenever
// one of the linked records is saved (the sport, the team, the season), so no screen can break it from the other side.
import type { seasons, sports, teams } from "@/db/schema";

type Sport = Pick<typeof sports.$inferSelect, "id">;
type Team = Pick<typeof teams.$inferSelect, "sportId" | "isActive">;
type Season = Pick<typeof seasons.$inferSelect, "sportId">;

export type SportLinkProblem = "main-team-other-sport" | "main-team-inactive" | "season-other-sport";

/** Every broken link of one sport; empty — the sport may be saved as it is. */
export function sportLinkProblems(sport: Sport, mainTeam: Team | null, currentSeason: Season | null): SportLinkProblem[] {
  const problems: SportLinkProblem[] = [];
  if (mainTeam && mainTeam.sportId !== sport.id) problems.push("main-team-other-sport");
  if (mainTeam && !mainTeam.isActive) problems.push("main-team-inactive");
  if (currentSeason && currentSeason.sportId !== sport.id) problems.push("season-other-sport");
  return problems;
}
