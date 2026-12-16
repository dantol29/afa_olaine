import { AppLink as Link } from "@/components/app-link";
import { ChevronRight, House } from "lucide-react";

import { CLUB_AUTHOR, type ArticlePage } from "@/lib/jaunumi";

import { ArticleHeroImage } from "./article-hero-image";
import { ArticleShareButtons } from "./article-share-buttons";
import { ClubPageGallery } from "./club-page-gallery";

/** A news article between the site's header and "Lasīt arī": the public page and the admin's «Priekšskatīt» draw it
 *  alike, so this file stays usable in the browser. `bodyHtml` is already sanitized (lib/rich-text.ts). `shareAddress`
 *  is the path the share buttons send; without it they send the address of the page they are on. */
export function ArticleView({ article, bodyHtml, shareAddress }: { article: ArticlePage; bodyHtml: string; shareAddress?: string | null }) {
  return (
    <article className="bg-page text-white">
      <section aria-label={article.title} data-site-hero className="relative isolate h-[68svh] min-h-[520px] overflow-hidden md:h-[76svh] md:min-h-[620px]">
        <ArticleHeroImage src={article.image} alt={article.title} />
        <div aria-hidden="true" className="absolute inset-0 hero-shade" />
        <nav aria-label="Atpakaļceļš" className="absolute inset-x-0 top-24 z-10 hidden md:top-28 md:block">
          <div className="mx-auto flex w-[calc(100%-3rem)] max-w-[1500px] items-center gap-3 pl-12 text-sm font-semibold text-white/80 md:w-[calc(100%-10rem)] md:pl-24">
            <Link href="/" aria-label="Sākums" className="transition-colors hover:text-brand focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-white"><House className="size-5" aria-hidden="true" /></Link>
            <ChevronRight className="size-4" aria-hidden="true" />
            <Link href="/jaunumi" className="font-heading text-base uppercase transition-colors hover:text-brand focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-white">Jaunumi</Link>
          </div>
        </nav>
      </section>

      <div className="relative z-10 mx-auto -mt-24 w-full max-w-[860px] bg-page px-6 pb-9 pt-8 sm:px-10 md:-mt-28 md:pb-12 md:pt-10">
        <div className="mb-4 flex flex-wrap items-center gap-x-4 gap-y-1 font-sans text-sm font-semibold uppercase tracking-wide sm:text-base">
          <span className="text-brand">{article.category}</span>
          <time dateTime={article.dateKey} className="text-white/65">{article.date}</time>
        </div>
        <h1 className="font-heading text-display-36 font-semibold uppercase leading-[0.96] tracking-[-0.02em] sm:text-display-48 lg:text-display-60">{article.title}</h1>
        <p className="mt-4 font-sans text-sm text-white/65">Autors: {article.authorPath
          ? <Link href={article.authorPath} className="text-white transition-colors hover:text-brand focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-brand">{article.authorName}</Link>
          : <span className="text-white">{article.authorName ?? CLUB_AUTHOR}</span>}{article.authorPosition ? ` — ${article.authorPosition}` : ""}</p>
        <div className="mt-7 flex justify-start">
          <ArticleShareButtons title={article.title} address={shareAddress} />
        </div>
      </div>

      <div className="mx-auto max-w-[860px] px-6 pb-20 pt-10 font-sans text-display-18 leading-[1.75] text-white/85 sm:px-10 sm:pb-28 sm:pt-14 sm:text-display-20">
        {article.excerpt && <p className="mb-9 text-display-20 font-semibold leading-[1.5] text-white sm:text-display-24">{article.excerpt}</p>}
        <div className="rich-page-content custom-page-body article-body" dangerouslySetInnerHTML={{ __html: bodyHtml }} />
      </div>
      {article.gallery.length > 0 && (
        <div className="mx-auto w-[calc(100%-3rem)] max-w-[1500px] pb-20 md:w-[calc(100%-10rem)] sm:pb-28">
          <ClubPageGallery title={article.title} layout="gallery" photos={article.gallery} />
        </div>
      )}
    </article>
  );
}
