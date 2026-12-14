"use client";

import { useEffect, useRef, useState } from "react";

import { Busy } from "@/components/admin/spinner";
import { ArticleView } from "@/components/article-view";
import { ClubPageContent } from "@/components/club-page-content";
import { EventView } from "@/components/event-view";
import { RelatedArticles } from "@/components/related-articles";
import { useSetMenuSection } from "@/components/site-nav-link";
import { PREVIEW_MESSAGE, PREVIEW_READY_MESSAGE, type PreviewPage } from "@/lib/page-preview";
import { previewLinkAction } from "@/lib/preview-links";
import { previewMenuPath } from "@/lib/site-menu";

/** How long the line saying where a click leads stays. */
const NOTE_MILLISECONDS = 6000;

/**
 * Shows what the admin window sends (only from this site's own window around the frame). A link opens in a new tab,
 * so the preview and the form stay as they are; a line at the bottom says where it leads.
 */
export function PreviewContent() {
  const [page, setPage] = useState<PreviewPage | null>(null);
  const [note, setNote] = useState<{ text: string } | null>(null);
  const shown = useRef<PreviewPage | null>(null);
  const setMenuSection = useSetMenuSection();

  useEffect(() => {
    setMenuSection(page ? previewMenuPath(page.kind) : null);
  }, [page, setMenuSection]);

  useEffect(() => {
    const receive = (event: MessageEvent) => {
      if (event.origin !== window.location.origin || event.source !== window.parent || event.data?.type !== PREVIEW_MESSAGE) return;
      shown.current = event.data.page as PreviewPage;
      setPage(shown.current);
    };
    const click = (event: MouseEvent) => {
      if (!(event.target instanceof Element)) return;
      // A new record has no address yet, so there is nothing its share buttons could send.
      if (event.target.closest('[aria-label="Dalīties ar rakstu"] button')) {
        const current = shown.current;
        if (!current || current.kind === "club") return;
        if (current.shareAddress === null) {
          event.preventDefault();
          event.stopPropagation();
          setNote({ text: "Dalīšanās pogas sāks darboties pēc saglabāšanas: lapai vēl nav adreses." });
        } else setNote({ text: `Dalīsies ar adresi ${new URL(current.shareAddress, window.location.origin).href}` });
        return;
      }
      const link = event.target.closest<HTMLAnchorElement>("a[href]");
      if (!link) return;
      // Before the link's own handlers: Next would otherwise change the page inside the frame.
      event.stopPropagation();
      setNote({ text: `Saite ved uz ${link.href}` });
      if (previewLinkAction(link.getAttribute("href") ?? "", event) === "browser") return;
      event.preventDefault();
      window.open(link.href, "_blank", "noopener,noreferrer");
    };
    const stay = (event: Event) => {
      event.preventDefault();
      event.stopPropagation();
    };
    window.addEventListener("message", receive);
    document.addEventListener("click", click, true);
    document.addEventListener("submit", stay, true);
    window.parent.postMessage({ type: PREVIEW_READY_MESSAGE }, window.location.origin);
    return () => {
      window.removeEventListener("message", receive);
      document.removeEventListener("click", click, true);
      document.removeEventListener("submit", stay, true);
    };
  }, []);

  useEffect(() => {
    if (!note) return;
    const timer = window.setTimeout(() => setNote(null), NOTE_MILLISECONDS);
    return () => window.clearTimeout(timer);
  }, [note]);

  if (!page) return <p className="px-6 pb-24 pt-40 text-center text-white/60"><Busy className="text-[#fbb040]">Ielādē priekšskatījumu...</Busy></p>;
  return (
    <>
      <Page page={page} />
      <p role="status" className={note ? "fixed inset-x-0 bottom-0 z-[60] break-all border-t border-[#fbb040] bg-black px-4 py-2 text-sm text-white" : "sr-only"}>
        {note?.text}
      </p>
    </>
  );
}

function Page({ page }: { page: PreviewPage }) {
  if (page.kind === "club") return <ClubPageContent title={page.title} description={page.description} bodyHtml={page.bodyHtml} media={page.media} />;
  if (page.kind === "event") return <EventView event={page.event} descriptionHtml={page.descriptionHtml} shareAddress={page.shareAddress} />;
  return (
    <>
      <ArticleView article={page.article} bodyHtml={page.bodyHtml} shareAddress={page.shareAddress} />
      <RelatedArticles articles={page.related} />
    </>
  );
}
