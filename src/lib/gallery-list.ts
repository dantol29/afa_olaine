// The gallery of a news article or an event as one ordered list: what the form sends, and how the save, the preview
// and the confirmation window read it. Import-free, so the browser and the server share one rule.
//
// The form sends `galleryList`, JSON `{ base, items }`: `base` are the gallery rows the form opened with, `items` the
// gallery as it should be — a saved row by its id, or the n-th of the new files sent in `galleryFiles` — each with its
// caption. The new files are sent in the order of the list.

import type { PagePhoto } from "@/lib/club-page-media";

export const GALLERY_LIST_FIELD = "galleryList";
export const GALLERY_FILES_FIELD = "galleryFiles";

/** As the club pages' captions. */
export const MAX_GALLERY_CAPTION_LENGTH = 240;

/**
 * New files of one save together (the cover included). A Server Action's whole request may be 6 MB (`bodySizeLimit`
 * in next.config.ts); the rest is room for the text fields (an article body is at most about 60 KB raw) and the
 * multipart overhead, so a request that passes this check is never cut off by Next before the save can answer.
 */
export const UPLOAD_BUDGET_BYTES = 5 * 1024 * 1024;

export const STALE_GALLERY_TEXT = "Galerija mainīta citā logā, atver no jauna.";
const UNREADABLE_TEXT = "Neizdevās nolasīt galeriju; atver formu no jauna.";
const FOREIGN_ROW_TEXT = "Kāds galerijas foto nepieder šim ierakstam; atver formu no jauna.";

/** Long enough for hundreds of photos with full captions; stops a huge field before it is parsed. */
const MAX_LIST_LENGTH = 200_000;

/** As the form writes it. */
export type GalleryListValue = { base: number[]; items: ({ row: number; caption: string } | { new: number; caption: string })[] };

export type GalleryEntry = { kind: "row"; rowId: number; caption: string | null } | { kind: "new"; fileIndex: number; caption: string | null };
export type GalleryList = { base: number[]; items: GalleryEntry[] };

/** A saved gallery row as the preview needs it. */
export type SavedGalleryPhoto = { id: number; src: string; alt: string | null };

const EMPTY_LIST = "[]";

/** "[]" when the record had no gallery and has none now: the admin's forms read a hidden "[]" as an empty field, so a
 *  new record's window does not list an empty gallery. */
export function galleryListText(value: GalleryListValue): string {
  return value.base.length === 0 && value.items.length === 0 ? EMPTY_LIST : JSON.stringify(value);
}

const isId = (value: unknown): value is number => Number.isSafeInteger(value) && (value as number) > 0;
const isIndex = (value: unknown): value is number => Number.isSafeInteger(value) && (value as number) >= 0;

/**
 * Reads the list. `fileCount` is the number of new files sent with it: each must be in the list exactly once, in the
 * order sent. The preview sends no files and passes null. A missing list is refused, not read as an empty gallery: a
 * form opened before this list existed would otherwise empty the gallery.
 */
export function parseGalleryList(raw: unknown, fileCount: number | null): GalleryList | { error: string } {
  if (typeof raw !== "string" || raw === "" || raw.length > MAX_LIST_LENGTH) return { error: UNREADABLE_TEXT };
  if (raw === EMPTY_LIST) return fileCount ? { error: UNREADABLE_TEXT } : { base: [], items: [] };
  let value: unknown;
  try {
    value = JSON.parse(raw);
  } catch {
    return { error: UNREADABLE_TEXT };
  }
  if (!value || typeof value !== "object" || Array.isArray(value)) return { error: UNREADABLE_TEXT };
  const { base, items } = value as Record<string, unknown>;
  if (!Array.isArray(base) || !base.every(isId) || !Array.isArray(items)) return { error: UNREADABLE_TEXT };

  const entries: GalleryEntry[] = [];
  const rows = new Set<number>();
  let nextFile = 0;
  for (const item of items) {
    if (!item || typeof item !== "object") return { error: UNREADABLE_TEXT };
    const { row, new: file, caption } = item as Record<string, unknown>;
    if (typeof caption !== "string") return { error: UNREADABLE_TEXT };
    const text = caption.trim();
    if (text.length > MAX_GALLERY_CAPTION_LENGTH) return { error: `Foto apraksts ir pārāk garš (līdz ${MAX_GALLERY_CAPTION_LENGTH} rakstzīmēm).` };
    if (isId(row) && file === undefined) {
      if (rows.has(row)) return { error: UNREADABLE_TEXT };
      rows.add(row);
      entries.push({ kind: "row", rowId: row, caption: text || null });
    } else if (isIndex(file) && row === undefined) {
      // New files are numbered in the order they are sent, so the n-th new entry is file n.
      if (file !== nextFile) return { error: UNREADABLE_TEXT };
      nextFile += 1;
      entries.push({ kind: "new", fileIndex: file, caption: text || null });
    } else {
      return { error: UNREADABLE_TEXT };
    }
  }
  if (fileCount !== null && nextFile !== fileCount) return { error: UNREADABLE_TEXT };
  return { base: [...base].sort((a, b) => a - b), items: entries };
}

/**
 * The list against the record's gallery rows now. Other rows than the form opened with: the gallery was saved
 * meanwhile in another tab, and saving this list would lose that, so the save is refused. A row not of this record
 * (a forged form, a copy of an event) is refused too. Null when the list fits.
 */
export function checkGalleryRows(list: GalleryList, currentRowIds: readonly number[]): string | null {
  const current = [...currentRowIds].sort((a, b) => a - b);
  if (current.join() !== list.base.join()) return STALE_GALLERY_TEXT;
  const owned = new Set(current);
  return list.items.some((item) => item.kind === "row" && !owned.has(item.rowId)) ? FOREIGN_ROW_TEXT : null;
}

/** The gallery a page shows for the list: saved rows with their alt, new photos at the given addresses. */
export function composeGallery(list: GalleryList, rows: readonly SavedGalleryPhoto[], newSources: readonly string[]): PagePhoto[] {
  return list.items.flatMap((item): PagePhoto[] => {
    if (item.kind === "row") {
      const row = rows.find((candidate) => candidate.id === item.rowId);
      return row ? [{ src: row.src, alt: row.alt ?? "", caption: item.caption ?? "" }] : [];
    }
    const src = newSources[item.fileIndex];
    return src ? [{ src, alt: "", caption: item.caption ?? "" }] : [];
  });
}

/** Latvian: 1, 21, 31… take the singular, 11 does not. */
const isSingular = (count: number) => count % 10 === 1 && count % 100 !== 11;
const counted = (count: number, one: string, many: string) => `${count} ${isSingular(count) ? one : many}`;

/**
 * The line of «Kas mainīsies»: `opened` is the gallery as the form opened, `current` as it is now (a new photo has no
 * row id).
 */
export function describeGalleryChange(
  opened: readonly { rowId: number; caption: string }[],
  current: readonly { rowId: number | null; caption: string }[],
): string {
  const kept = current.filter((item): item is { rowId: number; caption: string } => item.rowId !== null);
  const added = current.length - kept.length;
  const removed = opened.filter((item) => !kept.some((other) => other.rowId === item.rowId)).length;
  if (current.length === 0) return removed > 0 ? `galerija būs tukša: ${counted(removed, "noņemts", "noņemti")}` : "bez foto";
  const keptInOpenedOrder = opened.filter((item) => kept.some((other) => other.rowId === item.rowId)).map((item) => item.rowId);
  const reordered = kept.map((item) => item.rowId).join() !== keptInOpenedOrder.join();
  const captions = kept.filter((item) => item.caption.trim() !== (opened.find((other) => other.rowId === item.rowId)?.caption ?? "").trim()).length;
  const parts = [
    added > 0 ? counted(added, "jauns", "jauni") : "",
    removed > 0 ? counted(removed, "noņemts", "noņemti") : "",
    reordered ? "secība mainīta" : "",
    captions > 0 ? counted(captions, "apraksts mainīts", "apraksti mainīti") : "",
  ].filter(Boolean);
  return [`${current.length} foto`, parts.join(", ")].filter(Boolean).join(": ");
}

export function isOverUploadBudget(sizes: readonly number[]): boolean {
  return sizes.reduce((sum, size) => sum + size, 0) > UPLOAD_BUDGET_BYTES;
}

/** "1,2 MB": one decimal, Latvian comma, none for whole megabytes; anything above zero is at least 0,1. */
export function formatMegabytes(bytes: number): string {
  const tenths = bytes > 0 ? Math.max(1, Math.round(bytes / 1024 / 1024 * 10)) : 0;
  return `${tenths % 10 === 0 ? tenths / 10 : (tenths / 10).toFixed(1).replace(".", ",")} MB`;
}

/**
 * What «Priekšskatīt» shows of the gallery before the browser puts in the chosen files: the list over the record's
 * rows, and what a save would refuse, by the same rules as the save.
 */
export function previewGallery(raw: unknown, rows: readonly SavedGalleryPhoto[]): { gallery: PagePhoto[]; problem: string | null } {
  const list = parseGalleryList(raw, null);
  if ("error" in list) return { gallery: [], problem: list.error };
  return { gallery: composeGallery(list, rows, []), problem: checkGalleryRows(list, rows.map((row) => row.id)) };
}

/** A card of the gallery editor. */
export type EditorItem = {
  key: string;
  /** Null for a photo not saved yet. */
  rowId: number | null;
  src: string;
  caption: string;
  /** A saved photo marked to be taken out of the gallery when the form is saved. */
  removed: boolean;
  /** The file to be sent, and the picture it was made from, which «Izgriezt» cuts again. */
  file: File | null;
  original: File | null;
  /** The saved photo a cut one stands in for. */
  replaced: { rowId: number; src: string } | null;
};

/** «Izgriezt»: the cut picture is a new photo in the same place with the same caption; a saved row gives way to it. */
export function cropItem(item: EditorItem, cut: { file: File; src: string; original: File }): EditorItem {
  const replaced = item.replaced ?? (item.rowId === null ? null : { rowId: item.rowId, src: item.src });
  return { ...item, ...cut, rowId: null, replaced };
}

/**
 * «Kopēt»: a copy is a new record, so the saved rows stay with the original; the photos chosen and not saved yet go
 * with the copy as new ones, as the form's other unsaved edits do. A cut of a saved photo is such a new file.
 */
export function itemsForCopy(items: readonly EditorItem[]): EditorItem[] {
  return items.filter((item) => item.file !== null && !item.removed).map((item) => ({ ...item, rowId: null, replaced: null }));
}

/** Takes the cut back where it replaced a saved photo; the caption stays as typed. */
export function uncropItem(item: EditorItem): EditorItem {
  if (!item.replaced) return item;
  return { ...item, rowId: item.replaced.rowId, src: item.replaced.src, file: null, original: null, replaced: null };
}
