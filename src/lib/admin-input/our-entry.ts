import { parseOptionalId } from "@/lib/admin-input/sports";

// Input of "Tā ir mūsu komanda" (Pretinieki → card): the championship, and in it an existing entry or the name of a
// new one. Checks that need the database (the championship's sport, a free name, the games) are made in the write.

/** What the admin picked: `entryId` null — a new entry named `name`. */
export type OurEntryTarget = { championshipId: number; entryId: number | null; name: string };

const cleanName = (raw: unknown) => String(raw ?? "").replace(/\s+/g, " ").trim();

function parseTarget(championshipRaw: FormDataEntryValue | null, entryRaw: FormDataEntryValue | null, nameRaw: unknown) {
  const championshipId = parseOptionalId(championshipRaw);
  if (championshipId === null || championshipId === "invalid") return { error: "Jāizvēlas čempionāts." } as const;
  const entryId = parseOptionalId(entryRaw);
  if (entryId === "invalid") return { error: "Nederīgs pieteikums." } as const;
  const name = cleanName(nameRaw);
  if (entryId === null && !name) return { error: "Jāizvēlas pieteikums vai jānorāda jaunā pieteikuma nosaukums." } as const;
  return { target: { championshipId, entryId, name: entryId === null ? name : "" } satisfies OurEntryTarget } as const;
}

/** "Pārbaudīt": the target as the browser sends it (a plain object from the form's state). */
export function parseOurEntryTarget(input: { championshipId?: unknown; entryId?: unknown; name?: unknown }) {
  const text = (value: unknown) => (value === null || value === undefined ? null : String(value));
  return parseTarget(text(input.championshipId), text(input.entryId), input.name);
}

/** "Saglabāt": the target and the version of the plan the admin saw. */
export function parseOurEntryInput(formData: FormData) {
  const parsed = parseTarget(formData.get("championshipId"), formData.get("entryId"), formData.get("name"));
  if (parsed.error !== undefined) return { error: parsed.error } as const;
  const version = String(formData.get("version") ?? "");
  if (!version) return { error: "Vispirms pārbaudiet, kas tiks mainīts." } as const;
  return { target: parsed.target, version } as const;
}
