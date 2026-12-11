"use client";

import { useEffect, useState } from "react";

import { Busy } from "@/components/admin/spinner";
import { ClubPageContent } from "@/components/club-page-content";
import { type ClubPagePreview, PREVIEW_MESSAGE, PREVIEW_READY_MESSAGE } from "@/lib/club-page-preview";

/** Shows what the admin window sends (only from this site's own window around the frame). Links lead nowhere here. */
export function PreviewContent() {
  const [page, setPage] = useState<ClubPagePreview | null>(null);

  useEffect(() => {
    const receive = (event: MessageEvent) => {
      if (event.origin !== window.location.origin || event.source !== window.parent || event.data?.type !== PREVIEW_MESSAGE) return;
      setPage(event.data.page as ClubPagePreview);
    };
    const stay = (event: Event) => {
      if (event.type === "submit" || (event.target instanceof Element && event.target.closest("a[href]"))) {
        event.preventDefault();
        event.stopPropagation();
      }
    };
    window.addEventListener("message", receive);
    document.addEventListener("click", stay, true);
    document.addEventListener("auxclick", stay, true);
    document.addEventListener("submit", stay, true);
    window.parent.postMessage({ type: PREVIEW_READY_MESSAGE }, window.location.origin);
    return () => {
      window.removeEventListener("message", receive);
      document.removeEventListener("click", stay, true);
      document.removeEventListener("auxclick", stay, true);
      document.removeEventListener("submit", stay, true);
    };
  }, []);

  if (!page) return <p className="px-6 pb-24 pt-40 text-center text-white/60"><Busy className="text-[#fbb040]">Ielādē priekšskatījumu...</Busy></p>;
  return <ClubPageContent title={page.title} description={page.description} bodyHtml={page.bodyHtml} media={page.media} />;
}
