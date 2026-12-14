"use client";

import Image from "next/image";
import { Plus, Trash2 } from "lucide-react";
import { useEffect, useLayoutEffect, useRef, useState } from "react";

import { QUIET_BUTTON } from "@/components/admin/admin-dialog";
import { useAnnounceInput } from "@/components/admin/form-changes";
import { HelpTip } from "@/components/admin/help-tip";
import { IMAGE_ACCEPT, useImageUploadWindow } from "@/components/admin/image-upload";
import { MovedNote, MoveButtons, PlaceNumber } from "@/components/admin/move-buttons";
import {
  cropItem, describeGalleryChange, type EditorItem as Item, formatMegabytes, GALLERY_FILES_FIELD, GALLERY_LIST_FIELD, galleryListText, type GalleryListValue,
  isOverUploadBudget, itemsForCopy, MAX_GALLERY_CAPTION_LENGTH, uncropItem, UPLOAD_BUDGET_BYTES,
} from "@/lib/gallery-list";
import { prepareEach } from "@/lib/upload-image";
import { prepareAsIs } from "@/lib/upload-image-browser";

// The gallery of a news article or an event, edited photo by photo: add (several at once), remove, move with the
// arrows, a caption under each. Nothing is written until the form is saved; the form sends one ordered list
// (lib/gallery-list.ts) and the new files in its order. The club pages' photo editor was the model for the look only.

/** A saved gallery row as the form opens with it. */
export type GalleryEditorPhoto = { id: number; src: string; caption: string };

const FIELD_CLASS = "mt-1.5 w-full rounded-lg border border-slate-200 px-3 py-2 text-sm text-club-navy outline-none focus:border-club-red";
const PREPARING_TEXT = "Foto vēl tiek sagatavoti; uzgaidi un saglabā vēlreiz.";

/** The bytes chosen in the form's cover input, which the same save sends. */
function coverBytes(form: HTMLFormElement | null | undefined, coverInputName: string): number {
  const input = form?.elements.namedItem(coverInputName);
  return input instanceof HTMLInputElement ? Array.from(input.files ?? []).reduce((sum, file) => sum + file.size, 0) : 0;
}

export function GalleryEditor({ saved, coverInputName, coverName, isCopy = false }: {
  saved: GalleryEditorPhoto[];
  /** The form became a copy («Kopēt»): `saved` is then empty, and only the photos not saved yet stay. */
  isCopy?: boolean;
  /** The form's cover file input: its file counts in the size of one save. */
  coverInputName: string;
  /** The cover as the hint names it, e.g. «vāks». */
  coverName: string;
}) {
  const [items, setItems] = useState<Item[]>(() => saved.map((photo) => ({
    key: `row-${photo.id}`, rowId: photo.id, src: photo.src, caption: photo.caption, removed: false, file: null, original: null, replaced: null,
  })));
  const [copied, setCopied] = useState(isCopy);
  if (isCopy && !copied) {
    setCopied(true);
    setItems(itemsForCopy(items));
  }
  const [preparing, setPreparing] = useState(false);
  /** Chosen photos that could not be prepared, or a saved one that could not be opened for «Izgriezt». */
  const [problems, setProblems] = useState<string[]>([]);
  const [cropKey, setCropKey] = useState<string | null>(null);
  const [cover, setCover] = useState(0);
  /** A save was held back while chosen photos were still being prepared. */
  const [heldWhilePreparing, setHeldWhilePreparing] = useState(false);
  const alert = useRef<HTMLParagraphElement>(null);
  const listInput = useRef<HTMLInputElement>(null);
  const filesInput = useRef<HTMLInputElement>(null);
  const picker = useRef<HTMLInputElement>(null);

  const kept = items.filter((item) => !item.removed);
  const newFiles = kept.flatMap((item) => (item.file ? [item.file] : []));
  const newBytes = newFiles.reduce((sum, file) => sum + file.size, 0);
  let fileIndex = 0;
  const value: GalleryListValue = {
    base: saved.map((photo) => photo.id),
    items: kept.map((item) => (item.rowId === null ? { new: fileIndex++, caption: item.caption } : { row: item.rowId, caption: item.caption })),
  };
  const listText = galleryListText(value);
  const summary = describeGalleryChange(
    saved.map((photo) => ({ rowId: photo.id, caption: photo.caption })),
    kept.map((item) => ({ rowId: item.rowId, caption: item.caption })),
  );
  const overBudget = isOverUploadBudget([cover, newBytes]);
  const placeOf = (key: string) => kept.findIndex((item) => item.key === key) + 1;
  const openedPlaceOf = (rowId: number) => saved.findIndex((photo) => photo.id === rowId) + 1;

  // The new files travel in a named file input, in the list's order; it is filled before the form is told. It follows
  // the items, not the list text: two new photos swapped keep the same text ({new:0}, {new:1}) but change the files.
  useLayoutEffect(() => {
    if (!filesInput.current) return;
    const transfer = new DataTransfer();
    for (const item of items) if (item.file && !item.removed) transfer.items.add(item.file);
    filesInput.current.files = transfer.files;
  }, [items]);
  useAnnounceInput(listInput, listText);

  // Temporary addresses of chosen photos are let go when the editor goes.
  const sources = useRef<string[]>([]);
  useEffect(() => () => sources.current.forEach((src) => URL.revokeObjectURL(src)), []);

  // The cover is chosen elsewhere in the form; its size is read when it changes and again when the form is sent.
  useEffect(() => {
    const form = listInput.current?.form;
    if (!form) return;
    const readCover = () => setCover(coverBytes(form, coverInputName));
    form.addEventListener("change", readCover);
    return () => form.removeEventListener("change", readCover);
  }, [coverInputName]);

  // Runs before the form's own submit handling, which does nothing for a prevented submit: a request over the limit
  // would be cut off before the save could answer, so it is not sent, and what is chosen stays.
  const sendState = useRef({ preparing, newBytes });
  useLayoutEffect(() => {
    sendState.current = { preparing, newBytes };
  });
  useEffect(() => {
    const form = listInput.current?.form;
    if (!form) return;
    const holdBack = (event: SubmitEvent) => {
      const coverNow = coverBytes(form, coverInputName);
      setCover(coverNow);
      const { preparing: stillPreparing, newBytes: chosenBytes } = sendState.current;
      if (!stillPreparing && !isOverUploadBudget([coverNow, chosenBytes])) return;
      event.preventDefault();
      setHeldWhilePreparing(stillPreparing);
      // The message may be far below the button that was pressed.
      requestAnimationFrame(() => alert.current?.scrollIntoView({ block: "center" }));
    };
    form.addEventListener("submit", holdBack);
    return () => form.removeEventListener("submit", holdBack);
  }, [coverInputName]);

  function address(file: File) {
    const src = URL.createObjectURL(file);
    sources.current.push(src);
    return src;
  }

  function letGo(src: string) {
    URL.revokeObjectURL(src);
    sources.current = sources.current.filter((other) => other !== src);
  }

  async function add(chosen: File[]) {
    if (chosen.length === 0) return;
    setPreparing(true);
    setProblems([]);
    try {
      const { prepared, failed } = await prepareEach(chosen, (file) => prepareAsIs(file, "wide"));
      const added = prepared.map(({ file, original }): Item => {
        const src = address(file);
        return { key: src, rowId: null, src, caption: "", removed: false, file, original, replaced: null };
      });
      setItems((current) => [...current, ...added]);
      setProblems(failed);
    } finally {
      setPreparing(false);
      setHeldWhilePreparing(false);
    }
  }

  /** The window for one photo: a chosen one from its original, a saved one from what the site has. */
  const originals = useRef(new Map<string, File>());
  const upload = useImageUploadWindow({
    kind: "wide",
    onUse: (file) => {
      const item = items.find((candidate) => candidate.key === cropKey);
      const original = item && (item.original ?? originals.current.get(item.key));
      if (!item || !original) return;
      if (item.file) letGo(item.src);
      update(item.key, cropItem(item, { file, src: address(file), original }));
    },
  });

  async function crop(item: Item) {
    setProblems([]);
    setCropKey(item.key);
    if (item.original) return upload.open(item.original);
    try {
      const response = await fetch(item.src);
      if (!response.ok) throw new Error();
      const blob = await response.blob();
      const file = new File([blob], item.src.split("/").pop() || "foto", { type: blob.type });
      originals.current.set(item.key, file);
      upload.open(file);
    } catch {
      setProblems(["Neizdevās ielādēt saglabāto foto; mēģini vēlreiz."]);
    }
  }

  function update(key: string, change: Partial<Item>) {
    setItems((current) => current.map((item) => (item.key === key ? { ...item, ...change } : item)));
  }

  /** Swaps the photo with the nearest one still in the gallery; marked-for-removal photos keep their place. */
  function move(key: string, direction: "up" | "down") {
    setItems((current) => {
      const from = current.findIndex((item) => item.key === key);
      const step = direction === "up" ? -1 : 1;
      let to = from + step;
      while (to >= 0 && to < current.length && current[to].removed) to += step;
      if (to < 0 || to >= current.length) return current;
      const next = [...current];
      [next[from], next[to]] = [next[to], next[from]];
      return next;
    });
  }

  function remove(item: Item) {
    if (item.rowId !== null) return update(item.key, { removed: true });
    letGo(item.src);
    // A cut of a saved photo: that photo is the one taken out, and can be taken back.
    if (item.replaced) return update(item.key, { ...uncropItem(item), removed: true });
    // A photo not saved yet simply goes; it has nothing on the site to undo.
    setItems((current) => current.filter((other) => other.key !== item.key));
  }

  const total = formatMegabytes(cover + newBytes);
  const limit = formatMegabytes(UPLOAD_BUDGET_BYTES);

  return (
    <fieldset className="mt-4 min-w-0">
      <legend className="text-sm font-semibold text-club-navy">
        Galerija (nav <span className="whitespace-nowrap">obligāta) <HelpTip topic="content.gallery" label="Galerija" /></span>
      </legend>
      <p className="mt-1 text-xs text-slate-500">Secība kā mājaslapā. Jauni foto nāk saraksta beigās; uz vajadzīgo vietu tos pārvieto ar bultiņām.</p>
      <input ref={listInput} type="hidden" name={GALLERY_LIST_FIELD} value={listText} data-change-label="Galerija" data-change-kind="summary" data-change-text={summary} />
      <input ref={filesInput} type="file" name={GALLERY_FILES_FIELD} multiple hidden tabIndex={-1} aria-hidden="true" data-change-key={GALLERY_LIST_FIELD} />

      {items.length > 0 && (
        <ol className="mt-3 space-y-3">
          {items.map((item) => {
            const place = placeOf(item.key);
            const name = item.removed ? "noņemamais foto" : `${place}. foto`;
            return (
              <li key={item.key} aria-label={name} className="min-w-0 border border-slate-200 bg-white p-3">
                <div className="flex items-center justify-between gap-3">
                  {item.removed
                    ? <span className="text-sm text-slate-500">—</span>
                    : <PlaceNumber place={place} />}
                  {item.removed
                    ? <button type="button" onClick={() => update(item.key, { removed: false })} className="text-sm font-semibold text-club-navy underline decoration-1 underline-offset-4 hover:decoration-2">Atsaukt</button>
                    : (
                      <div className="flex shrink-0 items-center gap-2">
                        <button type="button" onClick={() => void crop(item)} disabled={preparing} aria-label={`Izgriezt ${name}`} className={QUIET_BUTTON}>Izgriezt</button>
                        <MoveButtons label={name} isFirst={place === 1} isLast={place === kept.length} onMove={(direction) => move(item.key, direction)} />
                        <button type="button" onClick={() => remove(item)} aria-label={`Noņemt ${name}`} title="Noņemt" className="admin-delete grid size-8 shrink-0 place-items-center"><Trash2 className="size-4" aria-hidden="true" /></button>
                      </div>
                    )}
                </div>
                <div className="mt-3 flex min-w-0 items-start gap-3">
                  <Image
                    src={item.src}
                    alt=""
                    width={160}
                    height={120}
                    unoptimized={item.file !== null}
                    className={`aspect-[4/3] w-24 shrink-0 bg-club-gray-light object-cover sm:w-32 ${item.removed ? "opacity-40" : ""}`}
                  />
                  <div className="min-w-0 flex-1">
                    {item.removed ? (
                      <p className="text-sm font-semibold text-amber-700">Tiks noņemts no galerijas, saglabājot</p>
                    ) : (
                      <label className="block text-xs font-medium text-club-navy">
                        Apraksts
                        <input
                          type="text"
                          value={item.caption}
                          maxLength={MAX_GALLERY_CAPTION_LENGTH}
                          placeholder="nav obligāts"
                          onChange={(event) => update(item.key, { caption: event.target.value })}
                          className={FIELD_CLASS}
                        />
                      </label>
                    )}
                    {item.file && <p className="mt-1 text-xs text-slate-500">jauns, vēl nav saglabāts · {formatMegabytes(item.file.size)}</p>}
                    {item.replaced && <button type="button" onClick={() => { letGo(item.src); update(item.key, uncropItem(item)); }} className="mt-1 text-xs font-semibold text-club-navy underline decoration-1 underline-offset-4 hover:decoration-2">Atsaukt izgriešanu</button>}
                    {!item.removed && item.rowId !== null && <MovedNote place={place} was={openedPlaceOf(item.rowId)} />}
                  </div>
                </div>
              </li>
            );
          })}
        </ol>
      )}

      <input
        ref={picker}
        type="file"
        accept={IMAGE_ACCEPT}
        multiple
        hidden
        onChange={(event) => {
          const chosen = Array.from(event.currentTarget.files ?? []);
          // The picker only hands files over; the same files may be chosen again.
          event.currentTarget.value = "";
          void add(chosen);
        }}
      />
      <button type="button" onClick={() => picker.current?.click()} disabled={preparing} className={`mt-3 inline-flex items-center gap-2 ${QUIET_BUTTON}`}>
        <Plus className="size-4" aria-hidden="true" />{preparing ? "Sagatavo…" : "Pievienot foto"}
      </button>
      <p className="mt-1 text-xs text-slate-500">
        Var izvēlēties vairākus uzreiz; tos ņem kā ir, rāmi var mainīt ar „Izgriezt”. Jaunie foto un {coverName} kopā: {total} no {limit}.
      </p>
      {problems.length > 0 && (
        <ul role="alert" className="mt-2 text-sm font-semibold text-club-red">
          {problems.map((problem, index) => <li key={index}>{problem}</li>)}
        </ul>
      )}
      {upload.window}
      {(overBudget || heldWhilePreparing) && (
        <p ref={alert} role="alert" className="mt-2 text-sm font-semibold text-club-red">
          {heldWhilePreparing
            ? PREPARING_TEXT
            : `Vienā saglabāšanā var nosūtīt līdz ${limit}, bet jaunie foto un ${coverName} kopā ir ${total}. Saglabā pa daļām: noņem dažus jaunos foto, saglabā, tad pievieno tos atkal. Izvēlētais nav pazudis.`}
        </p>
      )}
    </fieldset>
  );
}
