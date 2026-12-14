"use client";

import Image from "next/image";
import { Camera, Check, ImagePlus, Minus, Plus } from "lucide-react";
import { type CSSProperties, type KeyboardEvent, type PointerEvent, type ReactNode, useCallback, useEffect, useLayoutEffect, useReducer, useRef, useState } from "react";

import { AdminDialog, PRIMARY_BUTTON, QUIET_BUTTON } from "@/components/admin/admin-dialog";
import { Busy } from "@/components/admin/spinner";
import { bitmapSize, decodeImage, prepareImage } from "@/lib/upload-image-browser";
import {
  type Corner, FILE_CLEARED_EVENT, fileSizeText, type Frame, frameToDisplay, type ImageKind, type ImageSize, pixelsText, sizeChangeText,
  uploadWindowReducer,
} from "@/lib/upload-image";

// The upload window (prototype B): step 1 a crop frame, step 2 the result large, with its size and whether its
// background is see-through. What step 2 shows is the very file handed on; if the browser cannot prepare it, the
// window says so and hands on nothing. `useImageUploadWindow` is the one entry: a field (ImageUploadField below) or a
// photo list's «Izgriezt» opens it with a File and gets a File back.

/** Grey squares: a see-through background shows as them, an opaque one hides them. */
const CHECKERBOARD: CSSProperties = {
  backgroundColor: "#3a3a3a",
  backgroundImage: "conic-gradient(#5a5a5a 25%, transparent 0 50%, #5a5a5a 0 75%, transparent 0)",
  backgroundSize: "16px 16px",
};
/** The picture in step 1 and the result in step 2 never take more than this share of the screen's height, so the
 *  size and the background line stay in view without scrolling. */
const PICTURE_HEIGHT_SHARE = 0.42;
const ZOOM_STEP = 1.2;
/** Arrow keys move the frame by this share of the picture. */
const KEY_STEP_SHARE = 0.02;
/** The side of a corner's hit area on screen: a comfortable touch target around the small red square. */
const CORNER_HIT_SIZE = 44;
const CORNERS: { corner: Corner; square: string; cursor: string }[] = [
  { corner: "nw", square: "left-0 top-0", cursor: "cursor-nwse-resize" },
  { corner: "ne", square: "right-0 top-0", cursor: "cursor-nesw-resize" },
  { corner: "sw", square: "bottom-0 left-0", cursor: "cursor-nesw-resize" },
  { corner: "se", square: "bottom-0 right-0", cursor: "cursor-nwse-resize" },
];
export const IMAGE_ACCEPT = "image/jpeg,image/png,image/webp";

function useBoxWidth() {
  const ref = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0);
  useLayoutEffect(() => {
    const box = ref.current;
    if (!box) return;
    const observer = new ResizeObserver(() => setWidth(box.clientWidth));
    observer.observe(box);
    setWidth(box.clientWidth);
    return () => observer.disconnect();
  }, []);
  return { ref, width };
}

/** The scale at which a picture fits the box's width and the height share of the screen. */
function fitScale(image: ImageSize, boxWidth: number) {
  const maxHeight = Math.max(160, Math.round(window.innerHeight * PICTURE_HEIGHT_SHARE));
  return Math.min(boxWidth / image.width, maxHeight / image.height, 1);
}

function CropStage({ src, image, frame, onMove, onResize }: {
  src: string;
  image: ImageSize;
  frame: Frame;
  onMove: (dx: number, dy: number) => void;
  onResize: (start: Frame, corner: Corner, dx: number, dy: number) => void;
}) {
  const { ref, width } = useBoxWidth();
  const scale = width > 0 ? fitScale(image, width) : 0;
  const drag = useRef<{ pointer: number; startX: number; startY: number; frameX: number; frameY: number } | null>(null);
  const shown = frameToDisplay(frame, scale);
  const resize = useRef<{ pointer: number; startX: number; startY: number; frame: Frame; corner: Corner } | null>(null);
  // How far a hit area reaches into the frame: half of it, less on a small frame so that its middle still moves it.
  const insideX = Math.min(CORNER_HIT_SIZE / 2, shown.width / 3);
  const insideY = Math.min(CORNER_HIT_SIZE / 2, shown.height / 3);

  const onCornerDown = (corner: Corner) => (event: PointerEvent<HTMLSpanElement>) => {
    event.preventDefault();
    event.currentTarget.setPointerCapture(event.pointerId);
    resize.current = { pointer: event.pointerId, startX: event.clientX, startY: event.clientY, frame, corner };
  };
  const onCornerMove = (event: PointerEvent<HTMLSpanElement>) => {
    const start = resize.current;
    if (!start || start.pointer !== event.pointerId || scale === 0) return;
    onResize(start.frame, start.corner, (event.clientX - start.startX) / scale, (event.clientY - start.startY) / scale);
  };

  // Moves are measured from where the drag began, so small steps on a large picture do not round away.
  const onPointerDown = (event: PointerEvent<HTMLDivElement>) => {
    event.currentTarget.setPointerCapture(event.pointerId);
    drag.current = { pointer: event.pointerId, startX: event.clientX, startY: event.clientY, frameX: frame.x, frameY: frame.y };
  };
  const onPointerMove = (event: PointerEvent<HTMLDivElement>) => {
    const start = drag.current;
    if (!start || start.pointer !== event.pointerId || scale === 0) return;
    onMove(start.frameX + (event.clientX - start.startX) / scale - frame.x, start.frameY + (event.clientY - start.startY) / scale - frame.y);
  };
  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const step = Math.max(1, Math.round(Math.max(image.width, image.height) * KEY_STEP_SHARE));
    const moves: Record<string, [number, number]> = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] };
    const move = moves[event.key];
    if (!move) return;
    event.preventDefault();
    onMove(...move);
  };

  return (
    // The room around the picture holds the outer half of the hit areas at its edges.
    <div className="p-[22px]">
      <div ref={ref} className="w-full">
        {scale > 0 && (
          <div className="relative mx-auto touch-none select-none" style={{ width: image.width * scale, height: image.height * scale }}>
            {/* Only this layer is clipped, to keep the shade around the frame inside the picture. */}
            <div className="absolute inset-0 overflow-hidden">
              <Image src={src} alt="" width={Math.round(image.width * scale)} height={Math.round(image.height * scale)} unoptimized draggable={false} className="block size-full" />
              <div
                role="slider"
                tabIndex={0}
                aria-label="Rāmis: velciet vai pārvietojiet ar bultiņām; izmēru maina pogas − un +"
                aria-valuenow={frame.x}
                aria-valuemin={0}
                aria-valuemax={image.width - frame.width}
                aria-valuetext={`no kreisās ${frame.x} px, no augšas ${frame.y} px; ${pixelsText(frame)}`}
                data-autofocus
                onPointerDown={onPointerDown}
                onPointerMove={onPointerMove}
                onPointerUp={() => { drag.current = null; }}
                onPointerCancel={() => { drag.current = null; }}
                onKeyDown={onKeyDown}
                className="absolute cursor-move border-2 border-club-red shadow-[0_0_0_9999px_rgba(0,0,0,.55)] outline-none focus-visible:ring-2 focus-visible:ring-white"
                style={{ left: shown.left, top: shown.top, width: shown.width, height: shown.height }}
              >
                {CORNERS.map(({ corner, square }) => (
                  <span key={corner} aria-hidden="true" className={`absolute size-3 bg-club-red ${square}`} />
                ))}
              </div>
            </div>
            {CORNERS.map(({ corner, cursor }) => (
              <span
                key={corner}
                aria-hidden="true"
                data-corner={corner}
                onPointerDown={onCornerDown(corner)}
                onPointerMove={onCornerMove}
                onPointerUp={() => { resize.current = null; }}
                onPointerCancel={() => { resize.current = null; }}
                className={`absolute ${cursor}`}
                style={{
                  width: CORNER_HIT_SIZE,
                  height: CORNER_HIT_SIZE,
                  left: corner.endsWith("w") ? shown.left - (CORNER_HIT_SIZE - insideX) : shown.left + shown.width - insideX,
                  top: corner.startsWith("n") ? shown.top - (CORNER_HIT_SIZE - insideY) : shown.top + shown.height - insideY,
                }}
              />
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

function ResultStage({ src, size }: { src: string; size: ImageSize }) {
  const { ref, width } = useBoxWidth();
  const scale = width > 0 ? fitScale(size, width) : 0;
  return (
    <div ref={ref} className="w-full">
      {scale > 0 && (
        <div className="mx-auto" style={{ ...CHECKERBOARD, width: Math.round(size.width * scale), height: Math.round(size.height * scale) }}>
          <Image src={src} alt="Sagatavotais foto" width={Math.round(size.width * scale)} height={Math.round(size.height * scale)} unoptimized className="block size-full" />
        </div>
      )}
    </div>
  );
}

const STEP_TEXT = "mt-0 mb-3 text-sm text-slate-600";
const FOOTER = "mt-4 flex flex-wrap items-center justify-end gap-3 border-t border-slate-200 pt-4";

/** The upload window. `open(file)` starts it; `onUse` gets the prepared file, the one step 2 showed. */
export function useImageUploadWindow({ kind, onUse }: { kind: ImageKind; onUse: (file: File) => void }): { open: (file: File) => void; window: ReactNode } {
  const [state, dispatch] = useReducer(uploadWindowReducer, { step: "closed", generation: 0 });
  const bitmap = useRef<ImageBitmap | null>(null);
  const [originalUrl, setOriginalUrl] = useState<string | null>(null);
  const resultUrls = useRef<string[]>([]);

  const letGo = useCallback(() => {
    bitmap.current?.close();
    bitmap.current = null;
    setOriginalUrl((url) => { if (url) URL.revokeObjectURL(url); return null; });
    resultUrls.current.forEach((url) => URL.revokeObjectURL(url));
    resultUrls.current = [];
  }, []);
  useEffect(() => letGo, [letGo]);

  const open = useCallback((file: File) => {
    letGo();
    setOriginalUrl(URL.createObjectURL(file));
    dispatch({ type: "choose", file });
  }, [letGo]);

  const { step, generation } = state;
  const file = state.step === "closed" ? null : state.file;
  useEffect(() => {
    if (step !== "opening" || !file) return;
    let current = true;
    decodeImage(file).then(
      (decoded) => {
        if (!current) return decoded.close();
        bitmap.current = decoded;
        dispatch({ type: "opened", generation, image: bitmapSize(decoded), kind });
      },
      (error: Error) => { if (current) dispatch({ type: "failed", generation, message: error.message }); },
    );
    return () => { current = false; };
  }, [step, generation, file, kind]);

  const frame = state.step === "preparing" ? state.frame : null;
  useEffect(() => {
    if (step !== "preparing" || !frame || !file || !bitmap.current) return;
    let current = true;
    prepareImage(bitmap.current, frame, kind, file.name).then(
      (result) => {
        resultUrls.current.push(result.url);
        if (current) dispatch({ type: "prepared", generation, result });
      },
      (error: Error) => { if (current) dispatch({ type: "failed", generation, message: error.message }); },
    );
    return () => { current = false; };
  }, [step, generation, frame, file, kind]);

  const close = () => { dispatch({ type: "cancel" }); letGo(); };
  const use = () => {
    if (state.step !== "result") return;
    const chosen = state.result.file;
    dispatch({ type: "cancel" });
    letGo();
    onUse(chosen);
  };

  const original = file ? fileSizeText(file.size) : "";
  let body: ReactNode = null;
  let title = "Izgriezt foto";
  switch (state.step) {
    case "closed":
      break;
    case "opening":
      body = <p className={STEP_TEXT}><Busy>Atver foto…</Busy></p>;
      break;
    case "crop":
    case "preparing":
      body = (
        <>
          <p className={STEP_TEXT}>1. solis no 2: izgrieziet foto. Oriģināls: {pixelsText(state.image)} · {original}</p>
          {originalUrl && <CropStage src={originalUrl} image={state.image} frame={state.frame} onMove={(dx, dy) => dispatch({ type: "move", dx, dy })} onResize={(start, corner, dx, dy) => dispatch({ type: "resize", start, corner, dx, dy })} />}
          <div className="mt-3 flex items-center justify-between gap-3">
            <p className="text-sm text-slate-600">Velciet rāmi, lai to pārvietotu, vai stūri, lai mainītu izmēru.</p>
            <div className="flex gap-2">
              <button type="button" aria-label="Samazināt rāmi" onClick={() => dispatch({ type: "zoom", factor: 1 / ZOOM_STEP })} disabled={state.step !== "crop"} className={QUIET_BUTTON}><Minus className="size-4" aria-hidden="true" /></button>
              <button type="button" aria-label="Palielināt rāmi" onClick={() => dispatch({ type: "zoom", factor: ZOOM_STEP })} disabled={state.step !== "crop"} className={QUIET_BUTTON}><Plus className="size-4" aria-hidden="true" /></button>
            </div>
          </div>
          <div className={FOOTER}>
            {state.step === "preparing" && <Busy className="mr-auto text-sm text-slate-600">Sagatavo foto…</Busy>}
            <button type="button" onClick={() => dispatch({ type: "asIs" })} disabled={state.step !== "crop"} className={QUIET_BUTTON}>Izmantot kā ir</button>
            <button type="button" onClick={() => dispatch({ type: "next" })} disabled={state.step !== "crop"} className={PRIMARY_BUTTON}>Tālāk</button>
          </div>
        </>
      );
      break;
    case "result":
      title = "Pārbaudīt foto";
      body = (
        <>
          <p className={STEP_TEXT}>2. solis no 2: tā foto tiks saglabāts.</p>
          <ResultStage src={state.result.url} size={state.result} />
          <div className="mt-3 text-center" data-upload-result>
            <p className="text-2xl font-extrabold">{sizeChangeText(state.file.size, state.result.file.size)}</p>
            <p className="mt-1 text-sm text-slate-600">{pixelsText(state.image)} → {pixelsText(state.result)}</p>
            <p className="mt-1 text-sm font-semibold">{state.result.transparent ? "Fons: caurspīdīgs (PNG)" : "Fons: nav caurspīdīgs (JPEG)"}</p>
          </div>
          <div className={FOOTER}>
            <button type="button" onClick={() => dispatch({ type: "back" })} className={QUIET_BUTTON}>Atpakaļ</button>
            <button type="button" onClick={use} data-autofocus className={PRIMARY_BUTTON}>Lietot foto</button>
          </div>
          <p className="mt-2 text-right text-xs text-slate-500">Fails tiks saglabāts, kad nospiedīsiet „Saglabāt”.</p>
        </>
      );
      break;
    case "failed":
      title = state.crop ? "Pārbaudīt foto" : "Izgriezt foto";
      body = (
        <>
          <p role="alert" className="text-sm font-semibold text-club-red">{state.message}</p>
          <div className={FOOTER}>
            {state.crop && <button type="button" onClick={() => dispatch({ type: "back" })} className={QUIET_BUTTON}>Atpakaļ</button>}
          </div>
        </>
      );
      break;
  }

  return {
    open,
    window: <AdminDialog open={state.step !== "closed"} title={title} onClose={close}>{body}</AdminDialog>,
  };
}

/** Puts prepared files into a form's file input and tells the form, as choosing them would. */
export function putFiles(input: HTMLInputElement, files: readonly File[]) {
  const transfer = new DataTransfer();
  for (const file of files) transfer.items.add(file);
  input.files = transfer.files;
  input.dispatchEvent(new Event("change", { bubbles: true }));
}

/** The input that holds what is sent: unseen but not `hidden`, so that the browser can point at it when a required
 *  photo is missing or the chosen ones cannot be saved. */
export const HELD_FILES_CLASS = "pointer-events-none absolute bottom-0 left-4 size-px opacity-0";

const ROW_BUTTON_CLASS = "relative inline-flex h-7 min-w-7 items-center justify-center gap-2 rounded-lg border border-slate-200 px-2 text-xs font-semibold text-club-navy hover:border-club-red disabled:opacity-50 @4xl:px-3";

/** A form's photo field through the upload window: the named input only ever holds the prepared file. It tells the
 *  form when that changes (`change`), and follows the input when the form clears it after a save. */
export function ImageUploadField({ name, kind, changeLabel, buttonLabel = "Izvēlēties foto", required = false, form, disabled = false, rowOf }: {
  name: string;
  kind: ImageKind;
  /** The field's name in «Kas mainīsies». */
  changeLabel: string;
  buttonLabel?: string;
  required?: boolean;
  /** The id of the form the field belongs to, where it stands outside it. */
  form?: string;
  disabled?: boolean;
  /** In a table row: a small button for this person, without the chosen file's line under it. */
  rowOf?: string;
}) {
  const field = useRef<HTMLInputElement>(null);
  const picker = useRef<HTMLInputElement>(null);
  const [chosen, setChosen] = useState<{ file: File; url: string } | null>(null);

  const setChosenFile = useCallback((file: File | null) => {
    setChosen((previous) => {
      if (previous?.file === file) return previous;
      if (previous) URL.revokeObjectURL(previous.url);
      return file ? { file, url: URL.createObjectURL(file) } : null;
    });
  }, []);
  useEffect(() => {
    const input = field.current;
    if (!input) return;
    const follow = () => setChosenFile(input.files?.[0] ?? null);
    input.addEventListener("change", follow);
    input.addEventListener(FILE_CLEARED_EVENT, follow);
    return () => {
      input.removeEventListener("change", follow);
      input.removeEventListener(FILE_CLEARED_EVENT, follow);
    };
  }, [setChosenFile]);
  useEffect(() => () => setChosen((previous) => { if (previous) URL.revokeObjectURL(previous.url); return null; }), []);

  const put = (file: File | null) => {
    if (field.current) putFiles(field.current, file ? [file] : []);
  };
  const upload = useImageUploadWindow({ kind, onUse: put });
  const openPicker = () => picker.current?.click();

  return (
    <div className={rowOf ? "relative" : "relative mt-1.5"}>
      <input ref={field} type="file" name={name} form={form} disabled={disabled} required={required} tabIndex={-1} aria-label={changeLabel} data-change-label={changeLabel} onClick={(event) => { event.preventDefault(); picker.current?.click(); }} className={HELD_FILES_CLASS} />
      <input
        ref={picker}
        type="file"
        accept={IMAGE_ACCEPT}
        hidden
        onChange={(event) => {
          const file = event.currentTarget.files?.[0];
          // The picker only hands the file to the window; the same file may be chosen again.
          event.currentTarget.value = "";
          if (file) upload.open(file);
        }}
      />
      {rowOf ? (
        <button type="button" onClick={openPicker} disabled={disabled} title={chosen?.file.name ?? "Mainīt foto"} aria-label={`${chosen ? "Foto izvēlēts" : "Mainīt foto"}: ${rowOf}`} className={ROW_BUTTON_CLASS}>
          {chosen ? <Check className="size-4 text-club-red" aria-hidden="true" /> : <Camera className="size-4" aria-hidden="true" />}
          <span className="hidden whitespace-nowrap @4xl:inline">{chosen ? "Foto izvēlēts" : "Mainīt foto"}</span>
        </button>
      ) : (
        <div className="flex flex-wrap items-center gap-3">
          <button type="button" onClick={openPicker} disabled={disabled} className={`inline-flex items-center gap-2 ${QUIET_BUTTON}`}>
            <ImagePlus className="size-4" aria-hidden="true" />{chosen ? "Izvēlēties citu" : buttonLabel}
          </button>
          {chosen && (
            <>
              <Image src={chosen.url} alt="" width={48} height={48} unoptimized style={CHECKERBOARD} className="size-12 object-contain" />
              <span className="min-w-0 break-all text-sm text-slate-600">{chosen.file.name} · {fileSizeText(chosen.file.size)}; vēl nav saglabāts</span>
              <button type="button" onClick={() => put(null)} className="text-sm font-semibold text-club-navy underline decoration-1 underline-offset-4 hover:decoration-2">Atcelt izvēli</button>
            </>
          )}
        </div>
      )}
      {upload.window}
    </div>
  );
}
