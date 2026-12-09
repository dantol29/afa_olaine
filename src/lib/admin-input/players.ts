import { parseOptionalId } from "@/lib/admin-input/sports";
import { parseBirthdateIso } from "@/lib/birthdate";
import { isPersonStatus, MIN_SHIRT_NUMBER } from "@/lib/club-labels";

// Form input of the Spēlētāji card and of the Komandas → Sastāvs tab. A player needs no team. Checks that need the
// database (the stored position, the season of the team's sport, a repeated roster row) are made in the write.

const NUMBER_ERROR = "Numuram jābūt pozitīvam veselam skaitlim.";

function text(formData: FormData, name: string): string {
  return String(formData.get(name) ?? "").trim();
}

/** An optional shirt number: empty is none. */
function parseShirtNumber(raw: string): number | null | "invalid" {
  if (!raw) return null;
  const value = Number(raw);
  return Number.isSafeInteger(value) && value >= MIN_SHIRT_NUMBER ? value : "invalid";
}

/** Name and birthdate, both required for every player (namesakes are told apart by the date). */
function parseIdentity(formData: FormData) {
  const name = text(formData, "name");
  const birthdateText = text(formData, "birthdate");
  if (!name) return { error: "Vārds, uzvārds ir obligāts." } as const;
  if (!birthdateText) return { error: "Dzimšanas datums ir obligāts." } as const;
  const birthdate = parseBirthdateIso(birthdateText);
  if (!birthdate.ok) return { error: birthdate.error } as const;
  return { name, birthdate: birthdate.value } as const;
}

function parseStatusAndVisibility(formData: FormData) {
  const status = String(formData.get("status") ?? "");
  if (!isPersonStatus(status)) return { error: "Jāizvēlas statuss." } as const;
  return { status, isVisible: formData.get("isVisible") === "on" } as const;
}

/** The player's card (Pamati): main number, position and photo are the profile's. */
export function parsePlayerInput(formData: FormData) {
  const identity = parseIdentity(formData);
  if (identity.error !== undefined) return identity;
  const number = parseShirtNumber(text(formData, "number"));
  if (number === "invalid") return { error: NUMBER_ERROR } as const;
  const statusAndVisibility = parseStatusAndVisibility(formData);
  if (statusAndVisibility.error !== undefined) return statusAndVisibility;

  return {
    ...identity,
    adminNote: text(formData, "adminNote") || null,
    nationality: text(formData, "nationality") || null,
    number,
    position: text(formData, "position") || null,
    ...statusAndVisibility,
    removePhoto: formData.get("removePhoto") === "on",
  } as const;
}

/** A new player typed in the roster tab: only what the player record requires, plus status and visibility. */
export function parseNewRosterPlayerInput(formData: FormData) {
  const identity = parseIdentity(formData);
  if (identity.error !== undefined) return identity;
  const statusAndVisibility = parseStatusAndVisibility(formData);
  if (statusAndVisibility.error !== undefined) return statusAndVisibility;
  return { ...identity, ...statusAndVisibility } as const;
}

/** One roster row: number, position and photo in this team, and "aizgājis". */
export function parseRosterRowInput(formData: FormData) {
  const number = parseShirtNumber(text(formData, "number"));
  if (number === "invalid") return { error: NUMBER_ERROR } as const;
  return {
    number,
    position: text(formData, "position") || null,
    hasLeft: formData.get("hasLeft") === "on",
    removePhoto: formData.get("removePhoto") === "on",
  } as const;
}

/** A required record number picked in a form. */
export function parseRequiredId(raw: FormDataEntryValue | null, error: string) {
  const id = parseOptionalId(raw);
  return id === null || id === "invalid" ? ({ error } as const) : ({ id } as const);
}

/** The ticked roster rows of "Pārcelt atzīmētos uz…". */
export function parseRowIds(formData: FormData) {
  const ids = formData.getAll("rowIds").map((raw) => parseOptionalId(raw));
  if (ids.length === 0) return { error: "Atzīmējiet vismaz vienu spēlētāju." } as const;
  if (ids.some((id) => id === null || id === "invalid")) return { error: "Nederīga sastāva rinda." } as const;
  return { ids: [...new Set(ids as number[])] } as const;
}
