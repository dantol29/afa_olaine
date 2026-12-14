// The site's menu, written once for the header of the inner pages and the homepage's own header. The club's published
// pages stand between the two parts.

/** Whether the entry is marked as the section of the page at `path`: its own address or one under it. */
export function isMenuItemActive(href: string, path: string | null): boolean {
  return path === href || (href !== "/" && !!path?.startsWith(`${href}/`));
}

/** The section the admin's preview marks: it is shown under an admin address, so the page's kind says it. */
export function previewMenuPath(kind: "club" | "article" | "event"): string | null {
  if (kind === "article") return "/jaunumi";
  return kind === "event" ? "/kalendars" : null;
}

export const SITE_MENU = [
  { href: "/", label: "Sākums" },
  { href: "/jaunumi", label: "Jaunumi" },
  { href: "/komanda", label: "Komanda" },
  { href: "/akademija", label: "Akadēmija" },
  { href: "/futzals", label: "Futzāls" },
  { href: "/speles", label: "Spēles" },
  { href: "/kalendars", label: "Kalendārs" },
];

export const SITE_MENU_LAST = { href: "/kontakti", label: "Kontakti" };
