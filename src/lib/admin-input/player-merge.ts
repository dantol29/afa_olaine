import { parseOptionalId } from "@/lib/admin-input/sports";
import { CARD_FIELDS, NOTE_CHOICES, type NoteChoice, type PlayerMergeChoices, type Side } from "@/lib/admin-merge/player-merge-plan";

// Form input of "Apvienot spēlētājus": the player merged away, the version of the plan the admin saw and their choices
// (`field:<card field>`, `conflict:<conflict key>` = a | b, `note`, `confirmed`). Whether every conflict is answered
// and the warnings confirmed is checked against the plan rebuilt in the save.

const CONFLICT_PREFIX = "conflict:";
const FIELD_PREFIX = "field:";

const isSide = (value: unknown): value is Side => value === "a" || value === "b";

export function parsePlayerMergeInput(formData: FormData) {
  const mergedId = parseOptionalId(formData.get("mergedId"));
  const version = String(formData.get("version") ?? "");
  if (mergedId === null || mergedId === "invalid") return { error: "Jāizvēlas spēlētājs, ko apvienot." } as const;
  if (!version) return { error: "Vispirms pārbaudiet, kas tiks pārcelts." } as const;

  const fields: PlayerMergeChoices["fields"] = {};
  for (const field of CARD_FIELDS) {
    const value = formData.get(`${FIELD_PREFIX}${field}`);
    if (value === null) continue;
    if (!isSide(value)) return { error: "Nederīga lauka izvēle." } as const;
    fields[field] = value;
  }
  const conflicts: Record<string, Side> = {};
  for (const [name, value] of formData.entries()) {
    if (!name.startsWith(CONFLICT_PREFIX)) continue;
    if (!isSide(value)) return { error: "Nederīga konflikta izvēle." } as const;
    conflicts[name.slice(CONFLICT_PREFIX.length)] = value;
  }
  const noteValue = String(formData.get("note") ?? "both");
  if (!(NOTE_CHOICES as readonly string[]).includes(noteValue)) return { error: "Nederīga piezīmes izvēle." } as const;
  const choices: PlayerMergeChoices = { fields, conflicts, note: noteValue as NoteChoice, confirmed: formData.get("confirmed") === "on" };
  return { mergedId, version, choices } as const;
}
