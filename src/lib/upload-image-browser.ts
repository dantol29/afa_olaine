import {
  checkPreparedSize, type Frame, hasTransparentPixel, type ImageKind, type ImageSize, JPEG_QUALITY, outputFileName,
  outputSize, outputType, type PreparedImage, wholeFrame,
} from "@/lib/upload-image";

// The browser half of the upload window: decode, cut, scale, encode. Fails closed — any problem is an error the
// window shows, and the chosen file itself is never what gets sent.

const UNREADABLE_TEXT = "Pārlūks nevar atvērt šo failu kā attēlu. Izvēlieties JPEG, PNG vai WebP foto.";
const NOT_PREPARED_TEXT = "Pārlūks nevarēja sagatavot foto. Nekas netiks saglabāts; mēģiniet vēlreiz vai izvēlieties citu foto.";

/** Decodes the picture upright: "from-image" applies the phone's EXIF rotation, as an <img> shows it. Some Safari
 *  versions reject the options argument; they rotate by default, so the call is retried without it. */
export async function decodeImage(file: File): Promise<ImageBitmap> {
  try {
    return await createImageBitmap(file, { imageOrientation: "from-image" }).catch(() => createImageBitmap(file));
  } catch {
    throw new Error(UNREADABLE_TEXT);
  }
}

export function bitmapSize(bitmap: ImageBitmap): ImageSize {
  return { width: bitmap.width, height: bitmap.height };
}

/** A photo chosen among many: the whole picture by the same rules as the window's «Izmantot kā ir». */
export async function prepareAsIs(original: File, kind: ImageKind): Promise<File> {
  const bitmap = await decodeImage(original);
  try {
    const result = await prepareImage(bitmap, wholeFrame(bitmapSize(bitmap)), kind, original.name);
    URL.revokeObjectURL(result.url);
    return result.file;
  } finally {
    bitmap.close();
  }
}

/** Cuts the frame out of the picture at the kind's size; PNG when a pixel of the result is see-through, else JPEG.
 *  The canvas writes no EXIF, so where the photo was taken does not leave the browser. */
export async function prepareImage(bitmap: ImageBitmap, frame: Frame, kind: ImageKind, originalName: string): Promise<PreparedImage> {
  const size = outputSize(frame, kind);
  const canvas = document.createElement("canvas");
  canvas.width = size.width;
  canvas.height = size.height;
  const context = canvas.getContext("2d", { willReadFrequently: true });
  if (!context) throw new Error(NOT_PREPARED_TEXT);
  // Cut exactly first, then scale: drawing a source rectangle straight to a smaller size lets the browser's smoothing
  // pull in a few pixels from beyond the frame, a tint along the edges.
  const cut = await createImageBitmap(bitmap, frame.x, frame.y, frame.width, frame.height).catch(() => null);
  if (!cut) throw new Error(NOT_PREPARED_TEXT);
  context.imageSmoothingQuality = "high";
  context.drawImage(cut, 0, 0, size.width, size.height);
  cut.close();
  // The same canvas that is encoded is the one read, so the label matches the file.
  const transparent = hasTransparentPixel(context.getImageData(0, 0, size.width, size.height).data);
  const type = outputType(transparent);
  const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, type, type === "image/jpeg" ? JPEG_QUALITY : undefined));
  if (!blob || blob.type !== type) throw new Error(NOT_PREPARED_TEXT);
  const tooLarge = checkPreparedSize(blob.size);
  if (tooLarge) throw new Error(tooLarge);
  const file = new File([blob], outputFileName(originalName, type), { type });
  return { file, url: URL.createObjectURL(file), width: size.width, height: size.height, transparent };
}
