// Form input of a person's variants (Vadība and Spēlētāji cards): how sources write the name, or the person's number
// in one source type. A number belongs to one person of its source type; the write checks that.

const ALIAS_SOURCE_TYPES = ["lff", "viola"] as const;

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
