import { SAVED_TEXT } from "@/lib/admin-saved";

export const ENTRY_WITHOUT_TEAM_WARNING = "bez komandas pieteikuma spēles nebūs komandu izvēlē spēļu un kalendāra lapās.";

/** What saving an entry says; an entry without a team is saved, but with a warning. */
export function entrySavedMessage(teamCount: number): string {
  return teamCount > 0 ? SAVED_TEXT : `${SAVED_TEXT} Uzmanību: ${ENTRY_WITHOUT_TEAM_WARNING}`;
}
