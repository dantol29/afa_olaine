// Where visitors see a player, in words for the player's card. The same conditions as the team pages
// (public-team-data.ts): a profile and any list need «Rādīt mājaslapā»; a former player is on no team page.
import type { PersonStatus } from "@/lib/club-labels";
import { FOOTBALL_SPORT_KEY, FUTSAL_SPORT_KEY } from "@/lib/club-paths";

/** A team whose roster of its sport's current season has the player (not marked «aizgājis»). */
export type PlayerSiteTeam = { name: string; sportKey: string; isMain: boolean; isActive: boolean };

/** The team pages that list those teams: «Komanda», «Akadēmija (U15, U14)», «Futzāls (1. liga)». */
export function playerTeamPages(teams: readonly PlayerSiteTeam[]): string[] {
  const names = (rows: readonly PlayerSiteTeam[]) => rows.map((team) => team.name).join(", ");
  const academy = teams.filter((team) => team.sportKey === FOOTBALL_SPORT_KEY && !team.isMain && team.isActive);
  const futsal = teams.filter((team) => team.sportKey === FUTSAL_SPORT_KEY && team.isActive);
  return [
    // The main football team has its page whether or not it is marked active.
    teams.some((team) => team.sportKey === FOOTBALL_SPORT_KEY && team.isMain) ? "Komanda" : null,
    academy.length > 0 ? `Akadēmija (${names(academy)})` : null,
    futsal.length > 0 ? `Futzāls (${names(futsal)})` : null,
  ].filter((page) => page !== null);
}

export function playerSiteText(pages: readonly string[], status: PersonStatus, isVisible: boolean): string {
  if (!isVisible) return "Mājaslapā: nav redzams nekur (nav atzīmes «Rādīt mājaslapā»).";
  if (status === "former") return "Mājaslapā: tikai profils; komandu lapās nav, jo statuss ir «bijušais».";
  if (pages.length === 0) return "Mājaslapā: tikai profils; komandu lapās nav, jo nav neviena sastāvā pašreizējā sezonā.";
  return `Mājaslapā: profils un lapa ${pages.join("; ")}.`;
}
