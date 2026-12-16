"use client";

import Image from "next/image";
import { ImagePlus } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { QUIET_BUTTON } from "@/components/admin/admin-dialog";
import { HelpTip } from "@/components/admin/help-tip";
import { HELD_FILES_CLASS, IMAGE_ACCEPT, putFiles, useImageUploadWindow } from "@/components/admin/image-upload";
import type { ClubPageMedia } from "@/lib/club-page-media";
import { FILE_CLEARED_EVENT, fileSizeText, prepareEach } from "@/lib/upload-image";
import { prepareAsIs } from "@/lib/upload-image-browser";

const MAX_NEW_PHOTOS = 6;
const MAX_NEW_BYTES = 5 * 1024 * 1024;
const PREPARING_TEXT = "Foto vēl tiek sagatavoti; uzgaidi un saglabā vēlreiz.";

/** A new photo: `key` keeps its typed caption when «Izgriezt» replaces the file; `original` is what it is cut from. */
type NewPhoto = { key: string; file: File; original: File; preview: string };

const limitText = (files: readonly File[]) => (files.length > MAX_NEW_PHOTOS
  ? `Izvēlies ne vairāk kā ${MAX_NEW_PHOTOS} attēlus.`
  : files.reduce((sum, file) => sum + file.size, 0) > MAX_NEW_BYTES ? "Vienā reizē augšupielādē līdz 5 MB attēlu." : "");

export function PagePhotosEditor({ media }: { media: ClubPageMedia }) {
  const [photos, setPhotos] = useState<NewPhoto[]>([]);
  const [error, setError] = useState("");
  const [problems, setProblems] = useState<string[]>([]);
  const [preparing, setPreparing] = useState(false);
  const [cropKey, setCropKey] = useState<string | null>(null);
  const held = useRef<HTMLInputElement>(null);
  const picker = useRef<HTMLInputElement>(null);
  const previews = useRef<string[]>([]);
  useEffect(() => () => previews.current.forEach((url) => URL.revokeObjectURL(url)), []);
  // The form empties its file inputs after a save: the photos shown here are saved ones then.
  useEffect(() => {
    const input = held.current;
    const clear = () => { setPhotos([]); setError(""); setProblems([]); };
    input?.addEventListener(FILE_CLEARED_EVENT, clear);
    return () => input?.removeEventListener(FILE_CLEARED_EVENT, clear);
  }, []);

  const address = (file: File) => {
    const url = URL.createObjectURL(file);
    previews.current.push(url);
    return url;
  };
  /** Puts the photos into the form and holds the form back while they are over a limit. */
  const hold = (next: NewPhoto[]) => {
    const input = held.current;
    if (!input) return;
    const files = next.map((photo) => photo.file);
    const message = limitText(files);
    input.setCustomValidity(message);
    setError(message);
    setPhotos(next);
    putFiles(input, files);
  };

  const choose = async (chosen: File[]) => {
    if (chosen.length === 0) return;
    setPreparing(true);
    setProblems([]);
    held.current?.setCustomValidity(PREPARING_TEXT);
    const { prepared, failed } = await prepareEach(chosen, (file) => prepareAsIs(file, "wide"));
    hold(prepared.map(({ file, original }) => {
      const preview = address(file);
      return { key: preview, file, original, preview };
    }));
    setProblems(failed);
    setPreparing(false);
  };

  const upload = useImageUploadWindow({
    kind: "wide",
    onUse: (file) => hold(photos.map((photo) => (photo.key === cropKey ? { ...photo, file, preview: address(file) } : photo))),
  });
  return <fieldset className="mt-8 border-t border-line-strong pt-6">
    <legend className="px-1 text-base font-semibold">Fotoattēli un <span className="whitespace-nowrap">galerija <HelpTip topic="clubPage.photos" label="Fotoattēli un galerija" /></span></legend>
    <label className="mb-4 block max-w-sm text-sm font-medium">Attēlu izkārtojums<select name="imageLayout" defaultValue={media.layout} className="mt-1.5 w-full border border-line-strong px-3 py-2 text-sm"><option value="gallery">Foto galerija zem teksta</option><option value="sidebar">Attēli labajā kolonnā</option></select></label>
    <p className="mb-4 text-sm text-fg-subtle">Galerijā fotoattēlus var atvērt pilnā izmērā. Apraksts redzams zem attēla; alternatīvais teksts apraksta attēlu ekrānlasītājiem.</p>
    <div className="grid gap-4 sm:grid-cols-2">
      {media.photos.map((photo, index) => <div key={photo.src} data-row-label={`${index + 1}. attēls`} className="min-w-0 border border-line-strong bg-surface p-3">
        <Image src={photo.src} alt={photo.alt} width={400} height={300} className="aspect-[4/3] w-full bg-field object-contain" />
        <label className="mt-3 block text-xs font-medium">Apraksts<input name={`imageCaption:${photo.src}`} maxLength={240} defaultValue={photo.caption} className="mt-1 w-full border border-line-strong px-2 py-2 text-sm" /></label>
        <label className="mt-3 block text-xs font-medium">Alternatīvais teksts<input name={`imageAlt:${photo.src}`} maxLength={200} defaultValue={photo.alt} className="mt-1 w-full border border-line-strong px-2 py-2 text-sm" /></label>
        <label className="mt-3 flex min-h-control-md items-center gap-2 text-sm"><input type="checkbox" name="removeImages" value={photo.src} data-change-label="Attēli" data-change-text={`${index + 1}. attēls`} data-change-negate="" />Noņemt {index + 1}. attēlu</label>
      </div>)}
    </div>
    <div className="relative mt-4 text-sm font-medium">
      <p>Pievienot fotoattēlus</p>
      <input ref={held} type="file" name="images" multiple tabIndex={-1} aria-label="Jauni attēli" data-change-label="Jauni attēli" onClick={(event) => { event.preventDefault(); picker.current?.click(); }} className={HELD_FILES_CLASS} />
      <input
        ref={picker}
        type="file"
        accept={IMAGE_ACCEPT}
        multiple
        hidden
        onChange={(event) => {
          const chosen = Array.from(event.currentTarget.files ?? []);
          event.currentTarget.value = "";
          void choose(chosen);
        }}
      />
      <button type="button" onClick={() => picker.current?.click()} disabled={preparing} className={`mt-2 inline-flex items-center gap-2 ${QUIET_BUTTON}`}>
        <ImagePlus className="size-4" aria-hidden="true" />{preparing ? "Sagatavo…" : photos.length > 0 ? "Izvēlēties citus" : "Izvēlēties foto"}
      </button>
    </div>
    {problems.length > 0 && <ul role="alert" className="mt-2 text-sm text-danger">{problems.map((problem, index) => <li key={index}>{problem}</li>)}</ul>}
    {upload.window}
    {error && <p role="alert" className="mt-2 text-sm text-danger">{error}</p>}
    <p className="mt-2 text-xs text-fg-subtle">Līdz 6 attēliem; tos ņem kā ir, rāmi var mainīt ar „Izgriezt”. Katrs līdz 5 MB; viena augšupielāde kopā līdz 5 MB. Lielākus attēlus pievieno vairākās saglabāšanas reizēs.</p>
    <div className="mt-4 grid gap-4 sm:grid-cols-2">{photos.map(({ key, file, original, preview }, index) => <div key={key} className="min-w-0 border border-line-strong bg-surface p-3">
      <Image src={preview} alt="Jaunā fotoattēla priekšskatījums" width={400} height={300} unoptimized className="aspect-[4/3] w-full bg-field object-contain" />
      <div className="mt-2 flex items-center justify-between gap-3">
        <p className="min-w-0 truncate text-xs text-fg-subtle">{file.name} · {fileSizeText(file.size)}</p>
        <button type="button" onClick={() => { setCropKey(key); upload.open(original); }} aria-label={`Izgriezt ${index + 1}. jauno attēlu`} className={QUIET_BUTTON}>Izgriezt</button>
      </div>
      <label className="mt-3 block text-xs font-medium">Apraksts<input name="newImageCaption" data-change-label="Jauno attēlu apraksti" maxLength={240} className="mt-1 w-full border border-line-strong px-2 py-2 text-sm" /></label>
      <label className="mt-3 block text-xs font-medium">Alternatīvais teksts<input name="newImageAlt" data-change-label="Jauno attēlu alternatīvie teksti" maxLength={200} className="mt-1 w-full border border-line-strong px-2 py-2 text-sm" /></label>
    </div>)}</div>
  </fieldset>;
}
