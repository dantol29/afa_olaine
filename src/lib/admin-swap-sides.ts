// What the window of "Samainīt saimniekus un viesus" says. Pure.

export type SwapFacts = {
  homeScore: number | null;
  awayScore: number | null;
  homePenalties: number | null;
  awayPenalties: number | null;
  events: number;
  lineups: number;
  staff: number;
  /** Whether a source feeds the game. */
  hasSources: boolean;
};

const listed = (items: string[]) => (items.length < 2 ? items.join("") : `${items.slice(0, -1).join(", ")} un ${items[items.length - 1]}`);

/** What changes, and for a game from a source what the load will still do with it. */
export function swapSidesText(facts: SwapFacts): { changes: { label: string; before: string; after: string }[]; load: string[] } {
  const { homeScore, awayScore, homePenalties, awayPenalties, events, lineups, staff } = facts;
  const changes: { label: string; before: string; after: string }[] = [];
  if (homeScore !== null && awayScore !== null) changes.push({ label: "Rezultāts", before: `${homeScore}:${awayScore}`, after: `${awayScore}:${homeScore}` });
  if (homePenalties !== null && awayPenalties !== null) {
    changes.push({ label: "Pēcspēles sitieni", before: `${homePenalties}:${awayPenalties}`, after: `${awayPenalties}:${homePenalties}` });
  }
  const rows = [events && `notikumi: ${events}`, lineups && `sastāvā: ${lineups}`, staff && `vadībā: ${staff}`].filter(Boolean);
  if (rows.length > 0) changes.push({ label: "Protokola rindu puses", before: "", after: `apmainās (${rows.join(", ")})` });
  if (!facts.hasSources) return { changes, load: [] };
  // The load leaves alone only what the journal shows the admin changed: a score of 1:1 turned round is no change.
  const kept = [
    homeScore !== awayScore && "rezultātu",
    homePenalties !== awayPenalties && "pēcspēles sitienus",
    rows.length > 0 && "protokolu",
  ].filter((item) => item !== false);
  const load = [
    kept.length > 0
      ? `Šo spēli ielādē no avota. Pēc samaiņas ielāde tās ${listed(kept)} vairs nemainīs pati — tikai ieteiks.`
      : "Šo spēli ielādē no avota. Ielāde to atpazīs arī ar samainītām pusēm un turpinās to atjaunot.",
    "Datumu, laiku, vietu un stāvokli ielāde joprojām var atjaunot.",
  ];
  return { changes, load };
}
