import { mainChampionshipWarning } from "@/lib/admin-site-effects";
import type { MainChange } from "@/lib/rules/home-championship";

/** In a confirmation window: the action makes another championship the homepage's main one, and which. */
export function MainChangeWarning({ change }: { change: MainChange }) {
  return <p className="font-semibold text-club-red">Uzmanību: {mainChampionshipWarning(change)}</p>;
}
