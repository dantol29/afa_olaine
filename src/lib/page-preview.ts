// «Priekšskatīt» of a club page, a news article or an event: the message the admin window sends into its preview
// frame, and the photos a form has chosen but not uploaded yet. Browser code, server code and tests share it.
import type { ClubPagePreview } from "@/lib/club-page-preview";
import type { PagePhoto } from "@/lib/club-page-media";
import { composeGallery, GALLERY_FILES_FIELD, GALLERY_LIST_FIELD, parseGalleryList, type SavedGalleryPhoto } from "@/lib/gallery-list";
import type { EventPage } from "@/lib/event-page-server";
import type { ArticlePage } from "@/lib/jaunumi";
import type { RelatedArticle } from "@/lib/jaunumi-server";

/** The message the admin window sends into the preview frame, and the frame's "I am here". */
export const PREVIEW_MESSAGE = "page-preview";
export const PREVIEW_READY_MESSAGE = "page-preview-ready";

/** `shareAddress`: the page's public path, null while a new record has none. */
export type ArticlePreview = { article: ArticlePage; bodyHtml: string; related: RelatedArticle[]; shareAddress: string | null };
export type EventPreview = { event: EventPage; descriptionHtml: string | null; shareAddress: string | null };

export type PreviewPage =
  | ({ kind: "club" } & ClubPagePreview)
  | ({ kind: "article" } & ArticlePreview)
  | ({ kind: "event" } & EventPreview);

/**
 * Takes the chosen files out of the form's data, so only text goes to the server, and gives each a temporary address
 * (URL.createObjectURL). The gallery list stays in the data: the server checks it as a save would. `cover` is null
 * when no cover is chosen.
 */
export function takePreviewFiles(data: FormData, coverName: string, addressOf: (file: File) => string) {
  // An empty file input still sends one nameless file of no size.
  const chosen = (name: string) => data.getAll(name).filter((value): value is File => typeof value !== "string" && value.size > 0);
  const [coverFile] = chosen(coverName);
  const galleryFiles = chosen(GALLERY_FILES_FIELD);
  data.delete(coverName);
  data.delete(GALLERY_FILES_FIELD);
  const list = parseGalleryList(data.get(GALLERY_LIST_FIELD), null);
  return {
    cover: coverFile ? addressOf(coverFile) : null,
    gallery: "error" in list ? null : { list, sources: galleryFiles.map(addressOf) },
  };
}

export type PreviewFiles = ReturnType<typeof takePreviewFiles>;

/**
 * What a save would show: a chosen cover replaces the saved one; the gallery is the form's list over the saved rows
 * (`savedGallery`, as the server read them) with the chosen photos — the same composition a save's page reads back.
 */
export function withPreviewFiles<Page extends { image: string | null; gallery: PagePhoto[] }>(
  page: Page, files: PreviewFiles, savedGallery: readonly SavedGalleryPhoto[],
): Omit<Page, "image"> & { image: string | Exclude<Page["image"], string> } {
  return {
    ...page,
    image: (files.cover ?? page.image) as string | Exclude<Page["image"], string>,
    gallery: files.gallery ? composeGallery(files.gallery.list, savedGallery, files.gallery.sources) : page.gallery,
  };
}
