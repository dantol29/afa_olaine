import { parseDescription, parseOptionalId, parseOptionalInteger } from "@/lib/admin-input/sports";
import { parseBirthdateIso } from "@/lib/birthdate";
import { isPersonStatus } from "@/lib/club-labels";

// Form input of the Vadība screen: a person's card, a position, a name variant and a role. Checks that need the
// database (unique names, "also a player" taken, a repeated position) are made in the write.

const ALIAS_SOURCE_TYPES = ["lff", "viola"] as const;

export function parseStaffInput(formData: FormData) {
  const name = String(formData.get("name") ?? "").trim();
  const birthdateText = String(formData.get("birthdate") ?? "").trim();
  const description = parseDescription(formData.get("description"));
  const status = String(formData.get("status") ?? "");
  const isVisible = formData.get("isVisible") === "on";
  const playerId = parseOptionalId(formData.get("playerId"));
  const removePhoto = formData.get("removePhoto") === "on";

  if (!name) return { error: "Vārds ir obligāts." } as const;
  // Optional for staff; when given, stored as players' dates are, so "also a player" can compare them.
  const birthdate = birthdateText ? parseBirthdateIso(birthdateText) : null;
  if (birthdate && !birthdate.ok) return { error: birthdate.error } as const;
  if (description.error !== undefined) return { error: description.error } as const;
  if (!isPersonStatus(status)) return { error: "Jāizvēlas statuss." } as const;
  if (playerId === "invalid") return { error: "Nederīgs spēlētājs." } as const;

  return {
    name, birthdate: birthdate?.ok ? birthdate.value : null, description: description.value, status, isVisible, playerId, removePhoto,
  } as const;
}

/** A position: a role in a team, or in the whole club when the team is empty ("Klubs"). */
export function parsePositionInput(formData: FormData) {
  const roleId = parseOptionalId(formData.get("roleId"));
  const teamId = parseOptionalId(formData.get("teamId"));
  if (roleId === null || roleId === "invalid") return { error: "Jāizvēlas loma." } as const;
  if (teamId === "invalid") return { error: "Nederīga komanda." } as const;
  return { roleId, teamId } as const;
}

/** A variant of the person's name in sources, or their number in one source type (LFF, Viola). */
export function parseAliasInput(formData: FormData) {
  const kind = String(formData.get("kind") ?? "name");
  const sourceType = String(formData.get("sourceType") ?? "");
  const value = String(formData.get("value") ?? "").trim();

  if (!value) return { error: "Vērtība ir obligāta." } as const;
  if (kind === "name") return { kind: "name", sourceType: null, value } as const;
  if (kind !== "external_id") return { error: "Nederīgs varianta veids." } as const;
  if (!(ALIAS_SOURCE_TYPES as readonly string[]).includes(sourceType)) return { error: "Numuram jāizvēlas avots." } as const;
  return { kind: "external_id", sourceType, value } as const;
}

export function parseRoleInput(formData: FormData) {
  const name = String(formData.get("name") ?? "").trim();
  const sortOrder = parseOptionalInteger(formData.get("sortOrder"));
  if (!name) return { error: "Nosaukums ir obligāts." } as const;
  if (sortOrder === "invalid") return { error: "Secībai jābūt veselam skaitlim." } as const;
  return { name, sortOrder } as const;
}
