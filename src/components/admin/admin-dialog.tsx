"use client";

import { type KeyboardEvent as ReactKeyboardEvent, type ReactNode, useEffect, useId, useRef } from "react";

// The admin's modal window on the browser's own <dialog>: focus stays inside (Tab goes round), starts on the element
// marked `data-autofocus` when there is one, and Escape and a click beside the window close it.
// It sits inside the admin's theme in the document, so the theme's colours apply to it. Its content is mounted only
// while it is open.

/** Button looks used inside dialogs (and beside them); hover changes the border or the shade, never to a light fill. */
export const PRIMARY_BUTTON = "rounded-lg bg-club-red px-4 py-2 text-sm font-semibold text-white transition hover:bg-club-red-dark disabled:opacity-50";
export const QUIET_BUTTON = "rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm font-semibold text-club-navy transition hover:border-club-red disabled:opacity-50";

const FOCUSABLE = 'a[href], button:not(:disabled), input:not(:disabled):not([type="hidden"]), select:not(:disabled), textarea:not(:disabled), summary, iframe, [tabindex]:not([tabindex="-1"])';

/** The browser lets Tab leave a modal window for its own bar; this turns it round at either end. */
function keepTabInside(event: ReactKeyboardEvent<HTMLDialogElement>) {
  if (event.key !== "Tab") return;
  const items = [...event.currentTarget.querySelectorAll<HTMLElement>(FOCUSABLE)].filter((item) => item.getClientRects().length > 0);
  const edge = event.shiftKey ? items[0] : items.at(-1);
  if (!edge || (document.activeElement !== edge && document.activeElement !== event.currentTarget)) return;
  event.preventDefault();
  (event.shiftKey ? items.at(-1) : items[0])?.focus();
}

export function AdminDialog({ open, title, onClose, dismissible = true, size = "default", children }: {
  open: boolean;
  title: string;
  onClose: () => void;
  /** false while a write is on its way: neither Escape, a click beside it nor «Aizvērt» closes the window. */
  dismissible?: boolean;
  /** "screen": almost the whole screen, its content a column that takes the height left (a page preview). */
  size?: "default" | "screen";
  children: ReactNode;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const titleId = useId();

  useEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    if (open && !dialog.open) {
      dialog.showModal();
      // After showModal, which would otherwise leave the focus on the first button, «Aizvērt».
      dialog.querySelector<HTMLElement>("[data-autofocus]")?.focus();
    } else if (!open && dialog.open) dialog.close();
  }, [open]);

  // While a write is on its way Escape is swallowed before the browser acts on it: a second Escape closes a <dialog>
  // even when its `cancel` was refused, and the page below would take clicks until the window is back. On the window,
  // because the focus leaves the dialog when its button turns grey.
  useEffect(() => {
    if (!open || dismissible) return;
    const swallow = (event: KeyboardEvent) => { if (event.key === "Escape") event.preventDefault(); };
    window.addEventListener("keydown", swallow, true);
    return () => window.removeEventListener("keydown", swallow, true);
  }, [open, dismissible]);

  return (
    <dialog
      ref={ref}
      aria-labelledby={titleId}
      onKeyDown={keepTabInside}
      onCancel={(event) => { if (!dismissible) event.preventDefault(); }}
      onClose={() => {
        // Closed by some other close request of the browser (a back gesture) while sending: opened again.
        if (!dismissible && open) ref.current?.showModal();
        else onClose();
      }}
      // The padding is on the inner box, so a click that lands on the dialog itself is a click beside it.
      onClick={(event) => { if (dismissible && event.target === event.currentTarget) onClose(); }}
      className={`m-auto whitespace-normal border border-slate-200 bg-white text-left text-sm font-normal text-club-navy backdrop:bg-black/75 ${
        size === "screen" ? "h-[calc(100dvh-1.5rem)] max-h-none w-[calc(100vw-1.5rem)] max-w-none overflow-hidden" : "max-h-[85vh] w-[min(44rem,calc(100vw-2rem))] overflow-y-auto"
      }`}
    >
      {open && (
        <div className={size === "screen" ? "flex h-full flex-col p-3 sm:p-4" : "p-6"}>
          <div className={`flex items-start justify-between gap-4 ${size === "screen" ? "mb-2" : "mb-4"}`}>
            <h2 id={titleId} className="text-lg font-extrabold">{title}</h2>
            <button type="button" onClick={onClose} disabled={!dismissible} className={QUIET_BUTTON}>Aizvērt</button>
          </div>
          {children}
        </div>
      )}
    </dialog>
  );
}
