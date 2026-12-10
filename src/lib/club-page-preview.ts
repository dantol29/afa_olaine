// What the club page form holds right now, for «Priekšskatīt»: the same fields a save reads (admin-input/club-pages),
// with the photos not yet uploaded as files. Browser code and tests share it.
import type { ClubPageMedia, PagePhoto } from "@/lib/club-page-media";

/** The message the admin window sends into the preview frame, and the frame's "I am here". */
export const PREVIEW_MESSAGE = "club-page-preview";
export const PREVIEW_READY_MESSAGE = "club-page-preview-ready";

export type ClubPagePreview = { title: string; description: string; bodyHtml: string; media: ClubPageMedia };

const text = (value: FormDataEntryValue | null | undefined) => String(value ?? "").trim();

/** `saved`: the photos the page has now. `addressOf`: a temporary address of a chosen file (URL.createObjectURL). */
export function readPreviewDraft(data: FormData, saved: readonly PagePhoto[], addressOf: (file: File) => string) {
  const removed = new Set(data.getAll("removeImages").map(String));
  const kept = saved.filter((photo) => !removed.has(photo.src)).map((photo) => ({
    src: photo.src,
    alt: text(data.get(`imageAlt:${photo.src}`) ?? photo.alt),
    caption: text(data.get(`imageCaption:${photo.src}`) ?? photo.caption),
  }));
  const alts = data.getAll("newImageAlt");
  const captions = data.getAll("newImageCaption");
  // An empty file input still sends one nameless file of no size.
  const files = data.getAll("images").filter((value): value is File => typeof value !== "string" && value.size > 0);
  const added = files.map((file, index) => ({ src: addressOf(file), alt: text(alts[index]), caption: text(captions[index]) }));
  return {
    title: text(data.get("title")) || "Virsraksts",
    description: text(data.get("description")),
    body: String(data.get("body") ?? ""),
    actionButtons: String(data.get("actionButtons") ?? "[]"),
    layout: data.get("imageLayout") === "sidebar" ? "sidebar" as const : "gallery" as const,
    photos: [...kept, ...added],
    temporary: added.map((photo) => photo.src),
  };
}
