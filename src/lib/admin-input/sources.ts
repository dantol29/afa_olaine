import { sourceType, type SourceType } from "@/lib/source-types";
import { parseViolaTournamentLink, VIOLA_HOSTS } from "@/lib/sync/registry";

// Form input of an entry's Avoti: a connection's type (only when it is created), its named links and
// «Ielādēt automātiski».
// The links a type takes and which are required come from src/lib/source-types.ts.

const URL_PATTERN = /^https?:\/\/\S+$/i;

export type SourceLinkValue = { name: string; url: string };

/** `storedType` null: a new connection, the type is read from the form; otherwise the type never changes. */
export function parseSourceInput(formData: FormData, storedType: string | null) {
  const typeKey = storedType ?? String(formData.get("type") ?? "");
  const type: SourceType | null = sourceType(typeKey);
  if (!type) return { error: "Jāizvēlas avota veids." } as const;
  const isScheduled = formData.get("isScheduled") === "on";

  const links: SourceLinkValue[] = [];
  for (const link of type.links) {
    const url = String(formData.get(`link:${link.name}`) ?? "").trim();
    if (!url) {
      if (link.required) return { error: `Saite „${link.label}” ir obligāta.` } as const;
      continue;
    }
    if (!URL_PATTERN.test(url)) return { error: `Saitei „${link.label}” jāsākas ar https:// vai http://.` } as const;
    if (type.key === "viola" && !parseViolaTournamentLink(url)) {
      return { error: `Saitei „${link.label}” jābūt Viola turnīra kalendāram ar sezonu: https://${VIOLA_HOSTS[0]}/…?season=…` } as const;
    }
    links.push({ name: link.name, url });
  }
  return { type: type.key, isScheduled, links } as const;
}
