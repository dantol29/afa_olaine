import { parseOptionalId } from "@/lib/admin-input/sports";
import { MAX_EVENT_PLACE_LENGTH, textLength } from "@/lib/record-limits";

// Form input of the directories (Vietas, Pretinieki) and of "Apvienot ar…". Checks that need the database (unique
// names, the sport of both opponents) are made in the write.

export function parseVenueInput(formData: FormData) {
  const name = String(formData.get("name") ?? "").replace(/\s+/g, " ").trim();
  const address = String(formData.get("address") ?? "").trim();
  if (!name) return { error: "Nosaukums ir obligāts." } as const;
  // An event's place is named by its venue: a longer name would leave the events there impossible to save.
  if (textLength(name) > MAX_EVENT_PLACE_LENGTH) return { error: `Nosaukums nedrīkst būt garāks par ${MAX_EVENT_PLACE_LENGTH} zīmēm.` } as const;
  return { name, address: address || null } as const;
}

/** The sport is read only for a new opponent: an opponent stays in its sport (games pick opponents by sport). */
export function parseOpponentInput(formData: FormData, isNew: boolean) {
  const name = String(formData.get("name") ?? "").replace(/\s+/g, " ").trim();
  const sportId = parseOptionalId(formData.get("sportId"));
  const removeLogo = formData.get("removeLogo") === "on";
  if (!name) return { error: "Nosaukums ir obligāts." } as const;
  if (isNew && (sportId === null || sportId === "invalid")) return { error: "Jāizvēlas sporta veids." } as const;
  return { name, sportId: isNew ? sportId as number : undefined, removeLogo } as const;
}

/** "Apvienot ar…": the record that stays, and the moved rows the admin saw in the plan. */
export function parseMergeInput(formData: FormData) {
  const targetId = parseOptionalId(formData.get("targetId"));
  const version = String(formData.get("version") ?? "");
  if (targetId === null || targetId === "invalid") return { error: "Jāizvēlas, ar ko apvienot." } as const;
  if (!version) return { error: "Vispirms pārbaudiet, kas tiks pārcelts." } as const;
  return { targetId, version } as const;
}
