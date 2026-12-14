"use client";

import { unstable_rethrow } from "next/navigation";
import { type RefObject, useEffect, useRef, useState } from "react";

import { prepareClubPagePreview } from "@/app/admin/(protected)/club-pages/actions";
import { AdminDialog, QUIET_BUTTON } from "@/components/admin/admin-dialog";
import { NO_ANSWER_TEXT } from "@/components/admin/confirmed-action";
import { Busy } from "@/components/admin/spinner";
import type { PagePhoto } from "@/lib/club-page-media";
import { type ClubPagePreview, PREVIEW_MESSAGE, PREVIEW_READY_MESSAGE, readPreviewDraft } from "@/lib/club-page-preview";

// «Priekšskatīt» of a club page: a window nearly the size of the screen with the page as visitors would see it, taken
// from the form as it is now (unsaved text and photos not yet uploaded included). A frame, not a box: the site's
// layout follows the width of the screen, so only a frame of that width shows the phone layout.

const FRAME_ADDRESS = "/admin/priekskatijums/lapa";
const WIDTHS = { computer: { label: "Dators", pixels: 1280 }, phone: { label: "Telefons", pixels: 390 } } as const;
type Width = keyof typeof WIDTHS;

type Shown = { page: ClubPagePreview; problems: string[]; temporary: string[] };

export function ClubPagePreviewButton({ formRef, photos }: { formRef: RefObject<HTMLFormElement | null>; photos: readonly PagePhoto[] }) {
  const [shown, setShown] = useState<Shown | null>(null);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function open() {
    if (!formRef.current) return;
    setPending(true);
    setError(null);
    const draft = readPreviewDraft(new FormData(formRef.current), photos, (file) => URL.createObjectURL(file));
    try {
      const { bodyHtml, actions, problems } = await prepareClubPagePreview(draft.body, draft.actionButtons);
      const page = { title: draft.title, description: draft.description, bodyHtml, media: { layout: draft.layout, photos: draft.photos, actions } };
      setShown({ page, problems, temporary: draft.temporary });
    } catch (thrown) {
      unstable_rethrow(thrown);
      for (const address of draft.temporary) URL.revokeObjectURL(address);
      setError(NO_ANSWER_TEXT);
    } finally {
      setPending(false);
    }
  }

  function close() {
    for (const address of shown?.temporary ?? []) URL.revokeObjectURL(address);
    setShown(null);
  }

  return (
    <>
      <button type="button" onClick={open} disabled={pending} className={QUIET_BUTTON}>{pending ? <Busy>Atver...</Busy> : "Priekšskatīt"}</button>
      {error && <span role="alert" className="text-sm font-semibold text-club-red">{error}</span>}
      <AdminDialog open={shown !== null} title="Priekšskatījums" onClose={close} size="screen">
        {shown && <PreviewFrame shown={shown} />}
      </AdminDialog>
    </>
  );
}

function PreviewFrame({ shown }: { shown: Shown }) {
  const [width, setWidth] = useState<Width>("computer");
  const [box, setBox] = useState({ width: 0, height: 0 });
  const boxRef = useRef<HTMLDivElement>(null);
  const frameRef = useRef<HTMLIFrameElement>(null);

  useEffect(() => {
    const element = boxRef.current;
    if (!element) return;
    const observer = new ResizeObserver(([entry]) => setBox({ width: entry.contentRect.width, height: entry.contentRect.height }));
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    const send = (event: MessageEvent) => {
      const frame = frameRef.current?.contentWindow;
      if (!frame || event.source !== frame || event.origin !== window.location.origin || event.data?.type !== PREVIEW_READY_MESSAGE) return;
      frame.postMessage({ type: PREVIEW_MESSAGE, page: shown.page }, window.location.origin);
    };
    window.addEventListener("message", send);
    return () => window.removeEventListener("message", send);
  }, [shown]);

  // A computer screen wider than the window is drawn at its own width and scaled down; a phone is shown life size.
  const own = WIDTHS[width].pixels;
  const frameWidth = width === "computer" ? Math.max(own, box.width) : Math.min(own, box.width);
  const scale = frameWidth > 0 && box.width > 0 ? Math.min(1, box.width / frameWidth) : 1;

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="mb-3 flex flex-wrap items-center gap-2" role="group" aria-label="Ekrāna platums">
        {(Object.keys(WIDTHS) as Width[]).map((key) => (
          <button key={key} type="button" aria-pressed={width === key} onClick={() => setWidth(key)}
            className={`${QUIET_BUTTON} aria-pressed:border-club-red aria-pressed:text-club-red`}>
            {WIDTHS[key].label}
          </button>
        ))}
        <span className="text-xs text-slate-500">Kā redzēs apmeklētāji, ar vēl nesaglabātajām izmaiņām. Saites šeit nedarbojas.</span>
      </div>
      {shown.problems.map((problem) => <p key={problem} className="mb-2 text-sm font-semibold text-club-red">{problem}</p>)}
      <div ref={boxRef} className="relative min-h-0 flex-1 overflow-hidden bg-slate-100">
        <iframe
          ref={frameRef} src={FRAME_ADDRESS} title="Lapas priekšskatījums" className="absolute left-1/2 top-0 border-0 bg-black"
          style={{ width: frameWidth || "100%", height: box.height / scale || "100%", transform: `translateX(-50%) scale(${scale})`, transformOrigin: "top center" }}
        />
      </div>
    </div>
  );
}
