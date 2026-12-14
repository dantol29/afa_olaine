import { ArrowUpRight } from "lucide-react";

import { ClubPageGallery } from "@/components/club-page-gallery";
import { InnerPageHero } from "@/components/inner-page-hero";
import type { ClubPageMedia } from "@/lib/club-page-media";

/** A club page between the site's header and footer: the public page and the admin's «Priekšskatīt» draw it alike.
 *  `bodyHtml` is already sanitized (lib/rich-text.ts). */
export function ClubPageContent({ title, description, bodyHtml, media }: {
  title: string; description: string; bodyHtml: string; media: ClubPageMedia;
}) {
  const sidebar = media.layout === "sidebar" && media.photos.length > 0;
  return <>
    <InnerPageHero title={title} id="custom-page-title" />
    <div className={`mx-auto grid w-[calc(100%-3rem)] max-w-[1500px] gap-10 pb-16 pt-10 md:w-[calc(100%-10rem)] md:pb-24 md:pt-16 ${sidebar ? "lg:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)]" : ""}`}>
      <article className="min-w-0 font-sans text-lg leading-relaxed">
        <p className="club-page-measure mb-8 text-xl text-white/75">{description}</p>
        <div className="rich-page-content custom-page-body club-page-body" dangerouslySetInnerHTML={{ __html: bodyHtml }} />
        {media.actions.length > 0 && <div className="club-page-measure mt-8 flex flex-wrap gap-3">{media.actions.map((action, index) => <a key={index} href={action.href} target={action.newTab ? "_blank" : undefined} rel={action.newTab ? "noopener noreferrer" : undefined} className={`inline-flex min-h-12 max-w-full items-center justify-center gap-3 border px-5 py-3 text-center font-heading text-base font-semibold uppercase leading-snug transition-colors focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-[#fbb040] ${action.style === "primary" ? "border-[#fbb040] bg-[#fbb040] text-black hover:border-white hover:bg-white" : "border-white/50 text-white hover:border-[#fbb040] hover:bg-[#fbb040] hover:text-black"}`}>
          <span className="min-w-0 break-words">{action.label}</span><ArrowUpRight className="size-4 shrink-0" aria-hidden="true" />{action.newTab && <span className="sr-only"> (atveras jaunā cilnē)</span>}
        </a>)}</div>}
      </article>
      {media.photos.length > 0 && <div className={sidebar ? "min-w-0" : "min-w-0 border-t border-white/15 pt-10"}><ClubPageGallery photos={media.photos} title={title} layout={media.layout} /></div>}
    </div>
  </>;
}
