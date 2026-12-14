"use client";

import { usePathname, useSearchParams } from "next/navigation";
import { useEffect, useState } from "react";

import { SAVED_PARAM, SAVED_TEXT, savedMarkText } from "@/lib/admin-saved";

// "Saglabāts." in one place for every admin screen, so it survives a form that is rebuilt after its save. A short
// message goes away on its own; a longer one (counts, a warning) stays until it is closed.

const HIDE_AFTER_MS = 5000;
/** "Saglabāts.", "Pievienots." and the like; anything longer needs reading. */
const SHORT_MESSAGE_LENGTH = 24;

let show: ((text: string) => void) | null = null;

export function announceSaved(text: string = SAVED_TEXT): void {
  show?.(text);
}

export function SavedNotice() {
  const [notice, setNotice] = useState<{ id: number; text: string } | null>(null);
  const pathname = usePathname();
  const params = useSearchParams();

  useEffect(() => {
    show = (text) => setNotice((current) => ({ id: (current?.id ?? 0) + 1, text }));
    return () => { show = null; };
  }, []);

  // A redirect after a save brings the mark: it is shown once and taken out of the address.
  useEffect(() => {
    if (!params.has(SAVED_PARAM)) return;
    announceSaved(savedMarkText(params.get(SAVED_PARAM)));
    const rest = new URLSearchParams(params);
    rest.delete(SAVED_PARAM);
    window.history.replaceState(null, "", rest.size > 0 ? `${pathname}?${rest}` : pathname);
  }, [params, pathname]);

  useEffect(() => {
    if (!notice || notice.text.length > SHORT_MESSAGE_LENGTH) return;
    const timer = setTimeout(() => setNotice(null), HIDE_AFTER_MS);
    return () => clearTimeout(timer);
  }, [notice]);

  return (
    <div role="status" className="fixed right-4 bottom-4 z-50 max-w-md">
      {notice && (
        <div className="flex items-start gap-3 border-2 border-club-red bg-white px-4 py-3 text-sm font-semibold text-club-navy">
          <span>{notice.text}</span>
          <button type="button" onClick={() => setNotice(null)} aria-label="Aizvērt paziņojumu" className="font-bold text-club-red">×</button>
        </div>
      )}
    </div>
  );
}
