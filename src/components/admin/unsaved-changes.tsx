"use client";

import { useEffect, useRef, useState } from "react";

import { type ChangeLine, ConfirmDialog } from "@/components/admin/confirm-dialog";

// Asks before leaving admin work that is not saved. What counts as changed is the caller's to say: a form and a table
// tab both ask form-changes.ts, and the window lists what they report.
//
// - A link inside the site changes the page without unloading it, so a click on one is held and asked about in the
//   admin's own window (<LeaveWindow/>, mounted once in the admin layout).
// - Back and Forward are held the same way through the browser's Navigation API. The browser lets a page cancel only
//   one of them per click or key press in it, so a second Back in a row leaves without asking, and so does a browser
//   without the API. Holding those would take a history trick that breaks easily.
// - Closing the tab, reloading or leaving for another site shows the browser's own prompt (its text cannot be set).

const UNLISTED_LINE: ChangeLine = { label: "Lapā", before: "", after: "ir nesaglabātas izmaiņas" };

/** The unsaved changes of one form or table; null when it has none. */
type UnsavedCheck = () => ChangeLine[] | null;
type Leave = { lines: ChangeLine[]; go: () => void };

// One listener set for the whole page, however many guarded forms it has, so leaving asks once.
const checks = new Set<UnsavedCheck>();
let showLeaveWindow: ((leave: Leave | null) => void) | null = null;
/** Set while the confirmed navigation is under way, so it is not asked about again. */
let leaving = false;

function unsaved(): ChangeLine[] | null {
  const found = [...checks].map((check) => check()).filter((lines): lines is ChangeLine[] => lines !== null);
  if (found.length === 0) return null;
  const lines = found.flat();
  return lines.length > 0 ? lines : [UNLISTED_LINE];
}

function warnOnUnload(event: BeforeUnloadEvent) {
  if (leaving || !unsaved()) return;
  event.preventDefault();
  // Older browsers show the prompt only when returnValue is set.
  event.returnValue = "";
}

const samePage = (url: URL) => url.pathname === window.location.pathname && url.search === window.location.search;

function holdLinkClick(event: MouseEvent) {
  if (leaving || !showLeaveWindow) return;
  if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
  const link = (event.target as Element | null)?.closest?.("a[href]");
  if (!(link instanceof HTMLAnchorElement) || (link.target && link.target !== "_self") || link.hasAttribute("download")) return;
  const url = new URL(link.href, window.location.href);
  // Another site unloads this page, so the browser's own prompt covers it; a link to this same page changes nothing.
  if (url.origin !== window.location.origin || samePage(url)) return;
  const lines = unsaved();
  if (!lines) return;
  event.preventDefault();
  // Capturing on the document runs before the link's own handler, which would otherwise still navigate.
  event.stopPropagation();
  showLeaveWindow({
    lines,
    go: () => {
      leaving = true;
      // The same link again, so it navigates exactly as it would have.
      try {
        if (link.isConnected) link.click();
        else window.location.assign(url);
      } finally {
        leaving = false;
      }
    },
  });
}

/** The parts of the Navigation API used here. */
type TraverseEvent = Event & { navigationType: string; destination: { url: string; key: string; sameDocument: boolean } };
type BrowserNavigation = EventTarget & { traverseTo: (key: string) => { finished: Promise<unknown> } };
const browserNavigation = () => (window as unknown as { navigation?: BrowserNavigation }).navigation;

function holdTraversal(event: Event) {
  const { navigationType, destination } = event as TraverseEvent;
  // Another document unloads this one, so the browser's own prompt covers it.
  if (leaving || !showLeaveWindow || navigationType !== "traverse") return;
  // It goes through whatever the window says, so a window still open from the Back before it must not stay behind.
  if (!event.cancelable) return showLeaveWindow(null);
  if (!destination.sameDocument) return;
  if (samePage(new URL(destination.url))) return;
  const lines = unsaved();
  if (!lines) return;
  event.preventDefault();
  showLeaveWindow({
    lines,
    go: () => {
      leaving = true;
      browserNavigation()!.traverseTo(destination.key).finished.catch(() => {}).finally(() => { leaving = false; });
    },
  });
}

function register(check: UnsavedCheck) {
  if (checks.size === 0) {
    window.addEventListener("beforeunload", warnOnUnload);
    document.addEventListener("click", holdLinkClick, true);
    browserNavigation()?.addEventListener("navigate", holdTraversal);
  }
  checks.add(check);
}

function unregister(check: UnsavedCheck) {
  checks.delete(check);
  if (checks.size === 0) {
    window.removeEventListener("beforeunload", warnOnUnload);
    document.removeEventListener("click", holdLinkClick, true);
    browserNavigation()?.removeEventListener("navigate", holdTraversal);
  }
}

/** Asks before leaving while `readUnsaved` reports lines; not while saving, since a successful save usually redirects. */
export function useLeaveGuard(readUnsaved: UnsavedCheck, pending: boolean) {
  const latest = useRef({ readUnsaved, pending });

  useEffect(() => {
    latest.current = { readUnsaved, pending };
  }, [readUnsaved, pending]);

  useEffect(() => {
    const check = () => (latest.current.pending ? null : latest.current.readUnsaved());
    register(check);
    return () => unregister(check);
  }, []);
}

/** The window «Pamest lapu?» with the list of what is not saved. */
export function LeaveWindow() {
  const [leave, setLeave] = useState<Leave | null>(null);

  useEffect(() => {
    showLeaveWindow = setLeave;
    return () => { showLeaveWindow = null; };
  }, []);

  return (
    <ConfirmDialog
      open={leave !== null}
      pending={false}
      title="Pamest lapu?"
      confirmLabel="Pamest lapu"
      changesTitle="Nav saglabāts"
      changes={leave?.lines}
      danger
      onConfirm={() => {
        const go = leave?.go;
        setLeave(null);
        go?.();
      }}
      onClose={() => setLeave(null)}
    >
      <p>Pametot lapu, nesaglabātās izmaiņas pazudīs.</p>
    </ConfirmDialog>
  );
}
