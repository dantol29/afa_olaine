// What changing a sport's current season does to the site, said before it is saved.

export type SeasonChoice = { id: number; name: string; /** Active teams with nobody in this season's roster. */ emptyTeams: string[] };

/** The lines of the confirmation, or null when the current season stays as it is. `chosen` is null for "—". */
export function seasonChangeWarning(savedId: number | null, chosen: SeasonChoice | null): string[] | null {
  if ((chosen?.id ?? null) === savedId) return null;
  if (!chosen) {
    return ["Bez pašreizējās sezonas spēlētāji pazudīs no visu šī sporta veida komandu lapām, līdz sezonu izvēlēsies atkal. Sastāvi netiek dzēsti."];
  }
  const lines = [`Mājaslapa rādīs sezonas „${chosen.name}” sastāvus.`];
  if (chosen.emptyTeams.length > 0) {
    lines.push(`Šajā sezonā sastāva nav komandām: ${chosen.emptyTeams.join(", ")}. To lapās spēlētāju nebūs.`);
  }
  return lines;
}
