export type PageAction = { label: string; href: string; style: "primary" | "outline"; newTab: boolean };
export type PagePhoto = { src: string; alt: string; caption: string };
export type ClubPageMedia = { layout: "sidebar" | "gallery"; photos: PagePhoto[]; actions: PageAction[] };

function isPageLink(value: string): boolean {
  if (!value || value.length > 1000 || /[\\\s\u0000-\u001f\u007f]/.test(value)) return false;
  if (/^(\/(?!\/)|#)/.test(value)) return true;
  try { return ["https:", "http:", "mailto:", "tel:"].includes(new URL(value).protocol); }
  catch { return false; }
}

export function parsePageAction(value: unknown): PageAction {
  if (!value || typeof value !== "object") throw new Error("Pārbaudi pogas datus.");
  const action = value as Record<string, unknown>;
  const label = typeof action.label === "string" ? action.label.trim() : "";
  const href = typeof action.href === "string" ? action.href.trim() : "";
  if (!label || label.length > 80) throw new Error("Pogas tekstam jābūt no 1 līdz 80 rakstzīmēm.");
  if (!isPageLink(href)) throw new Error("Pogai norādi derīgu saiti: https://…, /klubs/…, mailto:… vai tel:…");
  return { label, href, style: action.style === "outline" ? "outline" : "primary", newTab: action.newTab === true };
}

const PAGE_ELEMENTS = 6;
const ALT_LENGTH = 200;
const CAPTION_LENGTH = 240;

function isPhotoSource(value: unknown): value is string {
  return typeof value === "string" && isPageLink(value) && /^(\/(?!\/)|https?:\/\/)/i.test(value);
}

/** What the old media text loses on the way into schema 1.0.0; position counts from 0 in the stored list. */
export type MediaLoss = { element: "photo" | "button" | "media"; position: number | null; reason: string };
export type StrictClubPageMedia = ClubPageMedia & { format: "empty" | "lines" | "json" | "unreadable"; losses: MediaLoss[] };

/** Unreadable elements are dropped first, then only the first six readable ones are kept — as the site always did. */
function keepFirstSix<T>(values: unknown[], read: (value: unknown) => T, element: MediaLoss["element"], losses: MediaLoss[]): T[] {
  const kept: T[] = [];
  values.forEach((value, position) => {
    let item: T;
    try {
      item = read(value);
    } catch (error) {
      losses.push({ element, position, reason: `not a valid ${element}: ${(error as Error).message}` });
      return;
    }
    if (kept.length === PAGE_ELEMENTS) losses.push({ element, position, reason: `more than six ${element}s` });
    else kept.push(item);
  });
  return kept;
}

/** A photo of the JSON format, with its alt and caption still at full length. */
function readPhoto(value: unknown): PagePhoto & { position?: number } {
  const photo = (value && typeof value === "object" ? value : {}) as Record<string, unknown>;
  if (!isPhotoSource(photo.src)) throw new Error("no photo address");
  return { src: photo.src, alt: typeof photo.alt === "string" ? photo.alt : "", caption: typeof photo.caption === "string" ? photo.caption : "" };
}

/**
 * The strict reading of a club page's media text, for the translation to schema 1.0.0 (technical plan 4.1а): the same
 * rules as the site, applied to both formats, with every element that does not make it listed instead of dropped
 * silently. Old newline-separated lists follow the same rules here, because schema 1.0.0 stores only photo addresses.
 */
export function parseClubPageMediaStrict(raw: string | null | undefined): StrictClubPageMedia {
  const losses: MediaLoss[] = [];
  const empty = (format: StrictClubPageMedia["format"]): StrictClubPageMedia => ({ format, layout: "gallery", photos: [], actions: [], losses });
  if (!raw?.trim()) return empty("empty");
  if (!raw.trim().startsWith("{")) {
    const lines = raw.split("\n").map((line) => line.trim()).filter(Boolean);
    const photos = keepFirstSix(lines, (src) => {
      if (!isPhotoSource(src)) throw new Error("no photo address");
      return { src, alt: "", caption: "" };
    }, "photo", losses);
    return { format: "lines", layout: "sidebar", photos, actions: [], losses };
  }
  let data: Record<string, unknown>;
  try {
    data = JSON.parse(raw);
  } catch {
    losses.push({ element: "media", position: null, reason: "unreadable JSON" });
    return empty("unreadable");
  }
  if (data?.version !== 1 || !Array.isArray(data.photos) || !Array.isArray(data.actions)) {
    losses.push({ element: "media", position: null, reason: "not version 1 with photos and actions" });
    return empty("unreadable");
  }
  const photoValues = data.photos as unknown[];
  const read = keepFirstSix(photoValues.map((value, position) => ({ value, position })), (item) => {
    const { value, position } = item as { value: unknown; position: number };
    return { ...readPhoto(value), position };
  }, "photo", losses);
  const photos = read.map(({ src, alt, caption, position }) => {
    if (alt.length > ALT_LENGTH || caption.length > CAPTION_LENGTH) losses.push({ element: "photo", position: position ?? null, reason: "alt or caption longer than allowed, shortened" });
    return { src, alt: alt.slice(0, ALT_LENGTH), caption: caption.slice(0, CAPTION_LENGTH) };
  });
  const actions = keepFirstSix(data.actions as unknown[], (value) => parsePageAction(value), "button", losses);
  return { format: "json", layout: data.layout === "sidebar" ? "sidebar" : "gallery", photos, actions, losses };
}

/** Existing newline-separated images remain readable; new edits use the same
 * text column for versioned media settings, captions and action buttons. */
export function parseClubPageMedia(raw: string | null | undefined): ClubPageMedia {
  if (raw?.trim() && !raw.trim().startsWith("{")) return {
    layout: "sidebar", actions: [],
    photos: raw.split("\n").map(src => src.trim()).filter(Boolean).map(src => ({ src, alt: "", caption: "" })),
  };
  const { layout, photos, actions } = parseClubPageMediaStrict(raw);
  return { layout, photos, actions };
}

export function serializeClubPageMedia(media: ClubPageMedia): string | null {
  return media.photos.length || media.actions.length ? JSON.stringify({ version: 1, ...media }) : null;
}
