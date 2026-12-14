// Two players of one list with the same shirt number are allowed (the club may well do it), but the admin is told in
// the window before saving. Pure: the lineup and roster tabs give it the numbers as they stand on screen.

export type NumberedPlayer = { name: string; number: string | number | null | undefined };

export function sharedNumberWarnings(players: readonly NumberedPlayer[], list = ""): string[] {
  const byNumber = new Map<number, string[]>();
  for (const { name, number } of players) {
    if (number === null || number === undefined || String(number).trim() === "") continue;
    const value = Number(number);
    byNumber.set(value, [...(byNumber.get(value) ?? []), name]);
  }
  return [...byNumber]
    .filter(([, names]) => names.length > 1)
    .map(([number, names]) => `Uzmanību: ${list ? `${list} — ` : ""}numurs ${number} ir vairākiem spēlētājiem: ${names.join(", ")}. Saglabāt var.`);
}
