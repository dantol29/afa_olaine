import { parseOptionalId } from "@/lib/admin-input/sports";
import { isTeamGender } from "@/lib/club-labels";

// Form input of a team's card (Komandas → Pamati). The admin offers men's and women's teams; a mixed team already in
// the database keeps its value, so the form shows it as a third choice only for that team.

export function parseTeamInput(formData: FormData) {
  const name = String(formData.get("name") ?? "").trim();
  const sportId = parseOptionalId(formData.get("sportId"));
  const gender = String(formData.get("gender") ?? "");
  const sortText = String(formData.get("sort") ?? "").trim();
  const sort = sortText ? Number(sortText) : 0;
  const isActive = formData.get("isActive") === "on";
  const removePhoto = formData.get("removePhoto") === "on";

  if (!name) return { error: "Nosaukums ir obligāts." } as const;
  if (sportId === null || sportId === "invalid") return { error: "Jāizvēlas sporta veids." } as const;
  if (!isTeamGender(gender)) return { error: "Jāizvēlas dzimums." } as const;
  if (!Number.isSafeInteger(sort)) return { error: "Secībai jābūt veselam skaitlim." } as const;

  return { name, sportId, gender, sort, isActive, removePhoto } as const;
}
