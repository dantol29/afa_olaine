import { MAX_BODY_LENGTH, MAX_RAW_BODY_LENGTH } from "@/lib/content-limits";
import { richTextHasContent, sanitizeRichText } from "@/lib/rich-text";

// Form input of the Sezonas screen: a sport's card and a season. Checks that need the database (unique names, the
// main team and current season rules) are made in the write.

/** Pages find their sport by this key, so it is a short fixed word: lowercase letters, digits and dashes. */
const SPORT_KEY_PATTERN = /^[a-z][a-z0-9-]*$/;
const DESCRIPTION_TOO_LONG = "Apraksts ir pārāk garš.";

/** An optional record number from a select: empty means none; anything else must be a positive whole number. */
export function parseOptionalId(raw: FormDataEntryValue | null): number | null | "invalid" {
  const text = String(raw ?? "").trim();
  if (!text) return null;
  const value = Number(text);
  return Number.isSafeInteger(value) && value > 0 ? value : "invalid";
}

/** An optional whole number (an order); empty means none. */
export function parseOptionalInteger(raw: FormDataEntryValue | null): number | null | "invalid" {
  const text = String(raw ?? "").trim();
  if (!text) return null;
  const value = Number(text);
  return Number.isSafeInteger(value) ? value : "invalid";
}

/** Rich text of a section or a person: sanitized HTML, or null when the editor holds nothing (no block is shown). */
export function parseDescription(raw: FormDataEntryValue | null): { value: string | null; error?: undefined } | { error: string } {
  const text = String(raw ?? "");
  if (text.length > MAX_RAW_BODY_LENGTH) return { error: DESCRIPTION_TOO_LONG };
  const html = sanitizeRichText(text);
  if (html.length > MAX_BODY_LENGTH) return { error: DESCRIPTION_TOO_LONG };
  return { value: richTextHasContent(html) ? html : null };
}

/** The sport's card. The key is read only for a new sport: it never changes afterwards. */
export function parseSportInput(formData: FormData, isNew: boolean) {
  const key = String(formData.get("key") ?? "").trim();
  const name = String(formData.get("name") ?? "").trim();
  const description = parseDescription(formData.get("description"));
  const mainTeamId = parseOptionalId(formData.get("mainTeamId"));
  const currentSeasonId = parseOptionalId(formData.get("currentSeasonId"));

  if (isNew && !SPORT_KEY_PATTERN.test(key)) {
    return { error: "Atslēga ir obligāta: mazie latīņu burti, cipari un domuzīmes (piem., futsal)." } as const;
  }
  if (!name) return { error: "Nosaukums ir obligāts." } as const;
  if (description.error !== undefined) return { error: description.error } as const;
  if (mainTeamId === "invalid") return { error: "Nederīga pamatkomanda." } as const;
  if (currentSeasonId === "invalid") return { error: "Nederīga sezona." } as const;

  return { key: isNew ? key : undefined, name, description: description.value, mainTeamId, currentSeasonId } as const;
}

export function parseSeasonInput(formData: FormData) {
  const name = String(formData.get("name") ?? "").trim();
  const sortOrder = parseOptionalInteger(formData.get("sortOrder"));

  if (!name) return { error: "Nosaukums ir obligāts." } as const;
  if (sortOrder === "invalid") return { error: "Secībai jābūt veselam skaitlim." } as const;

  return { name, sortOrder } as const;
}
