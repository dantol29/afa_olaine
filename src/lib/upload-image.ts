import { formatMegabytes } from "@/lib/gallery-list";

// The upload window's rules, without the browser: what size and format a photo leaves as, where the crop frame
// starts and how it moves and resizes, whether the result has a see-through background, and the window's steps. The browser
// part (upload-image-browser.ts) only decodes, draws and encodes by these rules; the window shows the very file that
// the form then sends.

/** Where a photo is shown decides how large it may be: about twice its widest showing, never enlarged. */
export const IMAGE_KINDS = {
  /** Shown across the page: news and event covers, the home page, galleries, club pages, a team's photo. */
  wide: { maxSide: 2280, aspect: null },
  /** People: the profile portrait is up to 560 × 700 px, hence a 4:5 frame. */
  person: { maxSide: 1400, aspect: 4 / 5 },
  /** Clubs, leagues, sponsors: shown 62–180 px. */
  logo: { maxSide: 512, aspect: null },
} as const;
export type ImageKind = keyof typeof IMAGE_KINDS;

export const JPEG_QUALITY = 0.85;
/** The server refuses larger files (lib/uploads.ts). */
export const MAX_UPLOAD_FILE_BYTES = 5 * 1024 * 1024;
/** Sent by ConfirmedForm to a file input it empties after a save, so a field showing its file follows. */
export const FILE_CLEARED_EVENT = "admin-file-cleared";
/** A frame smaller than this on either side is of no use and hard to grab. */
const MIN_FRAME_SIDE = 16;

export type ImageSize = { width: number; height: number };
/** The crop frame in whole pixels of the picture as it stands (after the phone's rotation). */
export type Frame = { x: number; y: number; width: number; height: number };

const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value));

export function wholeFrame(image: ImageSize): Frame {
  return { x: 0, y: 0, width: image.width, height: image.height };
}

/** The frame's width to height: the kind's own, or the picture's when the kind has none. */
export function frameAspect(image: ImageSize, kind: ImageKind): number {
  return IMAGE_KINDS[kind].aspect ?? image.width / image.height;
}

/** The largest frame of this proportion that fits the picture. */
function largestSize(image: ImageSize, aspect: number): ImageSize {
  if (image.width / image.height > aspect) return { width: Math.min(image.width, Math.round(image.height * aspect)), height: image.height };
  return { width: image.width, height: Math.min(image.height, Math.round(image.width / aspect)) };
}

/** The frame the window starts with: the largest of the kind's proportion, in the middle. */
export function proposedFrame(image: ImageSize, kind: ImageKind): Frame {
  const size = largestSize(image, frameAspect(image, kind));
  return { x: Math.round((image.width - size.width) / 2), y: Math.round((image.height - size.height) / 2), ...size };
}

export function moveFrame(frame: Frame, dx: number, dy: number, image: ImageSize): Frame {
  return {
    ...frame,
    x: clamp(Math.round(frame.x + dx), 0, image.width - frame.width),
    y: clamp(Math.round(frame.y + dy), 0, image.height - frame.height),
  };
}

/** «−/+»: scales the frame around its centre, keeping its proportion and the picture's edges. */
export function zoomFrame(frame: Frame, factor: number, image: ImageSize, aspect: number): Frame {
  const largest = largestSize(image, aspect);
  const minHeight = Math.min(largest.height, Math.max(MIN_FRAME_SIDE, Math.ceil(MIN_FRAME_SIDE / aspect)));
  const height = clamp(Math.round(frame.height * factor), minHeight, largest.height);
  const width = height === largest.height ? largest.width : clamp(Math.round(height * aspect), 1, largest.width);
  const centreX = frame.x + frame.width / 2;
  const centreY = frame.y + frame.height / 2;
  return {
    x: clamp(Math.round(centreX - width / 2), 0, image.width - width),
    y: clamp(Math.round(centreY - height / 2), 0, image.height - height),
    width,
    height,
  };
}

export type Corner = "nw" | "ne" | "sw" | "se";

/** A corner dragged by (dx, dy) picture pixels from where the drag began (`start`): the opposite corner stays, the
 *  frame stays inside the picture and never flips. With `aspect` the frame keeps that proportion, led by the axis the
 *  pointer moved further along; without it both sides follow the pointer. */
export function resizeFrame(start: Frame, corner: Corner, dx: number, dy: number, image: ImageSize, aspect: number | null): Frame {
  const west = corner.endsWith("w");
  const north = corner.startsWith("n");
  const anchorX = west ? start.x + start.width : start.x;
  const anchorY = north ? start.y + start.height : start.y;
  const room = { width: west ? anchorX : image.width - anchorX, height: north ? anchorY : image.height - anchorY };
  const grownX = west ? -dx : dx;
  const grownY = north ? -dy : dy;

  let width: number;
  let height: number;
  if (aspect === null) {
    width = clamp(Math.round(start.width + grownX), Math.min(MIN_FRAME_SIDE, room.width), room.width);
    height = clamp(Math.round(start.height + grownY), Math.min(MIN_FRAME_SIDE, room.height), room.height);
  } else {
    const grown = Math.abs(grownX) >= Math.abs(grownY * aspect) ? grownX : grownY * aspect;
    const largest = largestSize(room, aspect);
    const smallest = Math.min(largest.width, Math.max(MIN_FRAME_SIDE, Math.round(MIN_FRAME_SIDE * aspect)));
    width = clamp(Math.round(start.width + grown), smallest, largest.width);
    height = width === largest.width ? largest.height : clamp(Math.round(width / aspect), 1, largest.height);
  }
  return { x: west ? anchorX - width : anchorX, y: north ? anchorY - height : anchorY, width, height };
}

/** The frame on screen, for a picture shown `scale` times its pixel size. */
export function frameToDisplay(frame: Frame, scale: number) {
  return { left: frame.x * scale, top: frame.y * scale, width: frame.width * scale, height: frame.height * scale };
}

/** The size the cut-out leaves as: its longest side at most the kind's, never enlarged. */
export function outputSize(frame: Frame, kind: ImageKind): ImageSize {
  const maxSide = IMAGE_KINDS[kind].maxSide;
  const longest = Math.max(frame.width, frame.height);
  if (longest <= maxSide) return { width: frame.width, height: frame.height };
  const scale = maxSide / longest;
  return { width: Math.max(1, Math.round(frame.width * scale)), height: Math.max(1, Math.round(frame.height * scale)) };
}

/** RGBA pixels: one pixel not fully opaque makes the background see-through. */
export function hasTransparentPixel(rgba: Uint8ClampedArray): boolean {
  for (let index = 3; index < rgba.length; index += 4) if (rgba[index] < 255) return true;
  return false;
}

/** Only PNG keeps a see-through background; everything else goes as JPEG, which is far smaller for photos. */
export function outputType(transparent: boolean): "image/png" | "image/jpeg" {
  return transparent ? "image/png" : "image/jpeg";
}

export function outputFileName(name: string, type: "image/png" | "image/jpeg"): string {
  const base = name.replace(/\.[^./\\]*$/, "") || "foto";
  return `${base}${type === "image/png" ? ".png" : ".jpg"}`;
}

/** Null when the server will take the file, else what the window says instead of sending it. */
export function checkPreparedSize(bytes: number): string | null {
  if (bytes <= MAX_UPLOAD_FILE_BYTES) return null;
  return `Sagatavotais foto ir ${formatMegabytes(bytes)}, bet saglabāt var līdz ${formatMegabytes(MAX_UPLOAD_FILE_BYTES)}. Izgrieziet mazāku daļu vai izvēlieties citu foto.`;
}

/**
 * Photos chosen together are each prepared "as is", one at a time (large ones together would take too much memory).
 * One that cannot be prepared is named with the reason and left out: the chosen file itself is never handed on.
 */
export async function prepareEach(files: readonly File[], prepare: (file: File) => Promise<File>) {
  const prepared: { file: File; original: File }[] = [];
  const failed: string[] = [];
  for (const original of files) {
    try {
      prepared.push({ file: await prepare(original), original });
    } catch (error) {
      failed.push(`${original.name}: ${(error as Error).message}`);
    }
  }
  return { prepared, failed };
}

/** «180 KB» below a megabyte, «3,2 MB» above. */
export function fileSizeText(bytes: number): string {
  return bytes < 1024 * 1024 ? `${Math.max(1, Math.round(bytes / 1024))} KB` : formatMegabytes(bytes);
}

/** The result's size is always in KB, as the owner asked; the original's as it reads best. */
export function sizeChangeText(originalBytes: number, resultBytes: number): string {
  return `${fileSizeText(originalBytes)} → ${Math.max(1, Math.round(resultBytes / 1024))} KB`;
}

export function pixelsText(size: ImageSize): string {
  return `${size.width} × ${size.height} px`;
}

/** A prepared photo: the file the form will send and an address of that same file for showing it. */
export type PreparedImage = { file: File; url: string; width: number; height: number; transparent: boolean };

type Crop = { file: File; kind: ImageKind; image: ImageSize; frame: Frame };

/** The window's steps. `generation` changes with every new choice or preparation, so a late answer to an earlier
 *  one is ignored. Only "result" holds a file to use. */
export type UploadWindowState =
  | { step: "closed"; generation: number }
  | { step: "opening"; generation: number; file: File }
  | ({ step: "crop"; generation: number } & Crop)
  | ({ step: "preparing"; generation: number } & Crop)
  | ({ step: "result"; generation: number; result: PreparedImage } & Crop)
  | { step: "failed"; generation: number; file: File; message: string; crop: Crop | null };

export type UploadWindowAction =
  | { type: "choose"; file: File }
  | { type: "opened"; generation: number; image: ImageSize; kind: ImageKind }
  | { type: "move"; dx: number; dy: number }
  | { type: "zoom"; factor: number }
  | { type: "resize"; start: Frame; corner: Corner; dx: number; dy: number }
  | { type: "next" }
  | { type: "asIs" }
  | { type: "prepared"; generation: number; result: PreparedImage }
  | { type: "failed"; generation: number; message: string }
  | { type: "back" }
  | { type: "cancel" };

function cropOf(state: UploadWindowState): Crop | null {
  if (state.step === "failed") return state.crop;
  if (state.step === "crop" || state.step === "preparing" || state.step === "result") {
    const { file, kind, image, frame } = state;
    return { file, kind, image, frame };
  }
  return null;
}

export function uploadWindowReducer(state: UploadWindowState, action: UploadWindowAction): UploadWindowState {
  const generation = state.generation + 1;
  switch (action.type) {
    case "choose":
      return { step: "opening", generation, file: action.file };
    case "cancel":
      return { step: "closed", generation };
    case "opened": {
      if (state.step !== "opening" || action.generation !== state.generation) return state;
      const { image, kind } = action;
      return { step: "crop", generation: state.generation, file: state.file, kind, image, frame: proposedFrame(image, kind) };
    }
    case "move":
      if (state.step !== "crop") return state;
      return { ...state, frame: moveFrame(state.frame, action.dx, action.dy, state.image) };
    case "zoom":
      if (state.step !== "crop") return state;
      // A free frame keeps the shape it has now, however it got it; a fixed one the kind's own.
      return { ...state, frame: zoomFrame(state.frame, action.factor, state.image, IMAGE_KINDS[state.kind].aspect ?? state.frame.width / state.frame.height) };
    case "resize":
      if (state.step !== "crop") return state;
      return { ...state, frame: resizeFrame(action.start, action.corner, action.dx, action.dy, state.image, IMAGE_KINDS[state.kind].aspect) };
    case "next":
      if (state.step !== "crop") return state;
      return { ...state, step: "preparing", generation };
    case "asIs":
      if (state.step !== "crop") return state;
      return { ...state, step: "preparing", generation, frame: wholeFrame(state.image) };
    case "prepared":
      if (state.step !== "preparing" || action.generation !== state.generation) return state;
      return { ...state, step: "result", result: action.result };
    case "failed":
      if ((state.step !== "preparing" && state.step !== "opening") || action.generation !== state.generation) return state;
      return { step: "failed", generation: state.generation, file: state.file, message: action.message, crop: cropOf(state) };
    case "back": {
      const crop = cropOf(state);
      if (!crop || (state.step !== "result" && state.step !== "failed")) return state;
      return { step: "crop", generation, ...crop };
    }
  }
}
