"use client";

import { usePathname, useSearchParams } from "next/navigation";
import { useEffect, useRef, useState } from "react";

import { SAVED_PARAM, SAVED_TEXT, savedMarkText } from "@/lib/admin-saved";
import { addNotice, type Notice, removeNotice } from "@/lib/notice-stack";

// "Saglabāts." in one place for every admin screen, so it survives a form that is rebuilt after its save. The notices
// stand in a stack, the newest on top; when one goes away the ones above it move down. A short message goes away on
// its own; a longer one (counts, a warning) stays until it is closed.

const HIDE_AFTER_MS = 5000;
/** "Saglabāts.", "Pievienots." and the like; anything longer needs reading. */
const SHORT_MESSAGE_LENGTH = 24;

let show: ((text: string) => void) | null = null;

export function announceSaved(text: string = SAVED_TEXT): void {
  show?.(text);
}

function NoticeBox({ notice, onClose }: { notice: Notice; onClose: (id: number) => void }) {
  useEffect(() => {
    if (notice.text.length > SHORT_MESSAGE_LENGTH) return;
    const timer = setTimeout(() => onClose(notice.id), HIDE_AFTER_MS);
    return () => clearTimeout(timer);
  }, [notice, onClose]);

  return (
    <div className="flex items-start gap-3 border-2 border-brand bg-surface px-4 py-3 text-sm font-semibold text-fg">
      <span>{notice.text}</span>
      <button type="button" onClick={() => onClose(notice.id)} aria-label="Aizvērt paziņojumu" className="font-bold text-brand">×</button>
    </div>
  );
}

export function SavedNotice() {
  const [notices, setNotices] = useState<Notice[]>([]);
  const lastId = useRef(0);
  const pathname = usePathname();
  const params = useSearchParams();

  useEffect(() => {
    show = (text) => {
      lastId.current += 1;
      const notice = { id: lastId.current, text };
      setNotices((current) => addNotice(current, notice));
    };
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

  const close = (id: number) => setNotices((current) => removeNotice(current, id));

  // Anchored at the bottom: a new notice grows the stack upward, and a removed one lets those above it down.
  return (
    <div role="status" className="fixed right-4 bottom-4 z-50 flex max-w-md flex-col gap-2">
      {notices.map((notice) => <NoticeBox key={notice.id} notice={notice} onClose={close} />)}
    </div>
  );
}
