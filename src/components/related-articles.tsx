import { AppLink as Link } from "@/components/app-link";

import type { RelatedArticle } from "@/lib/jaunumi-server";

/** "Lasīt arī" under a news article; nothing when there are no other articles. */
export function RelatedArticles({ articles }: { articles: RelatedArticle[] }) {
  if (articles.length === 0) return null;
  return (
    <section aria-labelledby="related-news-title" className="mx-auto w-[calc(100%-3rem)] max-w-[1500px] pb-16 md:w-[calc(100%-10rem)]">
      <h2 id="related-news-title" className="font-heading text-display-30 font-semibold uppercase leading-none sm:text-display-42">Lasīt arī</h2>
      <div className="mt-7 grid gap-5 md:grid-cols-3">
        {articles.map((related) => <Link key={related.slug} href={related.path} className="block bg-surface p-5 transition-colors hover:text-brand focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-brand">
          <p className="mb-3 font-sans text-sm text-white/60">{related.date}</p>
          <h3 className="font-heading text-display-24 font-semibold uppercase leading-tight">{related.title}</h3>
        </Link>)}
      </div>
    </section>
  );
}
