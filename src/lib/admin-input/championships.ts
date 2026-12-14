import { parseOptionalId, parseOptionalInteger } from "@/lib/admin-input/sports";
import { PLAYERS_PER_SIDE } from "@/lib/club-labels";
import { regulationProblems } from "@/lib/record-checks";

// Form input of Čempionāti: the championship's card and an entry's Pamati. Checks that need the database (unique
// names, games that block a season change or a move) are made in the write.

export function parseChampionshipInput(formData: FormData) {
  const name = String(formData.get("name") ?? "").replace(/\s+/g, " ").trim();
  const seasonId = parseOptionalId(formData.get("seasonId"));
  const playersPerSide = parseOptionalInteger(formData.get("playersPerSide"));
  const periods = parseOptionalInteger(formData.get("periods"));
  const periodMinutes = parseOptionalInteger(formData.get("periodMinutes"));
  const isCurrent = formData.get("isCurrent") === "on";
  const isFriendly = formData.get("isFriendly") === "on";
  const isScoreless = formData.get("isScoreless") === "on";
  const removeLogo = formData.get("removeLogo") === "on";

  if (!name) return { error: "Nosaukums ir obligāts." } as const;
  if (seasonId === null || seasonId === "invalid") return { error: "Jāizvēlas sezona." } as const;
  if (playersPerSide === "invalid" || (playersPerSide !== null && !(PLAYERS_PER_SIDE as readonly number[]).includes(playersPerSide))) {
    return { error: "Spēlētāju skaitam jābūt 5, 7, 9 vai 11." } as const;
  }
  if (periods === "invalid" || periodMinutes === "invalid" || (periods !== null && periods <= 0) || (periodMinutes !== null && periodMinutes <= 0)) {
    return { error: "Puslaiku skaitam un minūtēm jābūt pozitīviem veseliem skaitļiem." } as const;
  }
  // The end of a game is computed only when both are known, so one without the other is a typing slip.
  if ((periods === null) !== (periodMinutes === null)) return { error: "Norādiet gan puslaiku skaitu, gan minūtes, vai nevienu." } as const;

  const [problem] = regulationProblems(periods, periodMinutes);
  if (problem) return { error: problem.message } as const;

  return { name, seasonId, playersPerSide, periods, periodMinutes, isCurrent, isFriendly, isScoreless, removeLogo } as const;
}

export function parseEntryInput(formData: FormData) {
  const name = String(formData.get("name") ?? "").replace(/\s+/g, " ").trim();
  const teamIds: number[] = [];
  for (const raw of formData.getAll("teamIds")) {
    const id = parseOptionalId(raw);
    if (id === "invalid") return { error: "Nederīga komanda." } as const;
    if (id !== null && !teamIds.includes(id)) teamIds.push(id);
  }
  if (!name) return { error: "Nosaukums ir obligāts." } as const;
  return { name, teamIds } as const;
}

export function parseEntryMoveInput(formData: FormData) {
  const championshipId = parseOptionalId(formData.get("championshipId"));
  if (championshipId === null || championshipId === "invalid") return { error: "Jāizvēlas čempionāts." } as const;
  return { championshipId } as const;
}
