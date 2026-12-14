import { STANDINGS_LINK_NAME } from "@/lib/rules/home-championship";

// Connection types and the named links each one takes. The type is chosen once, when the connection is created; the
// database keeps only the type key and "name + address" pairs, everything else lives here (the parsers of the
// background sync read their addresses by these names too).

/** The page of our team in the championship: the LFF parser reads the entry's roster and games from it. */
export const TEAM_LINK_NAME = "team";
/** The tournament page on Viola: its list of games. */
export const TOURNAMENT_LINK_NAME = "tournament";

export type SourceLinkType = { name: string; label: string; required: boolean };
export type SourceType = { key: string; label: string; links: readonly SourceLinkType[] };

export const SOURCE_TYPES = [
  {
    key: "lff",
    label: "LFF",
    links: [
      { name: TEAM_LINK_NAME, label: "Komandas lapa", required: true },
      { name: STANDINGS_LINK_NAME, label: "Tabula", required: false },
    ],
  },
  {
    key: "viola",
    label: "Viola",
    links: [{ name: TOURNAMENT_LINK_NAME, label: "Turnīra lapa", required: true }],
  },
] as const satisfies readonly SourceType[];

export type SourceTypeKey = (typeof SOURCE_TYPES)[number]["key"];

export function sourceType(key: string): SourceType | null {
  return SOURCE_TYPES.find((type) => type.key === key) ?? null;
}

/** "LFF", or the stored key itself for a type this version does not know. */
export function sourceTypeLabel(key: string): string {
  return sourceType(key)?.label ?? key;
}

/** Whether the typed addresses are not the saved ones: a check of the source would read the saved ones. */
export function hasUnsavedLinks(typed: Readonly<Record<string, string>>, saved: readonly { name: string; url: string }[]): boolean {
  return Object.entries(typed).some(([name, url]) => url.trim() !== (saved.find((link) => link.name === name)?.url ?? ""));
}
