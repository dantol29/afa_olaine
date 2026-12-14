import type { Metadata } from "next";
import { notFound, permanentRedirect } from "next/navigation";

import { ArticlePageContent } from "@/components/article-page-content";
import { RelatedArticles } from "@/components/related-articles";
import { SiteEnding } from "@/components/site-ending";
import { SiteHeader } from "@/components/site-header";
import { getArticleByAddress, getRelatedArticles } from "@/lib/jaunumi-server";
import { getSiteUrl } from "@/lib/site-url";
import { pageMetadata } from "@/lib/page-metadata";
import { StructuredData } from "@/components/structured-data";
import { BreadcrumbData } from "@/components/breadcrumb-data";

type ArticlePageProps = { params: Promise<{ slug: string }> };

export async function generateMetadata({ params }: ArticlePageProps): Promise<Metadata> {
  const found = await getArticleByAddress((await params).slug);
  if (!found) return { title: "Raksts nav atrasts | AFA Olaine" };
  const { article } = found;

  return {
    ...pageMetadata({
      title: `${article.title} | AFA Olaine`,
      description: article.excerpt,
      path: article.path,
      image: article.image,
    }),
    openGraph: {
      type: "article",
      locale: "lv_LV",
      siteName: "AFA Olaine",
      url: article.path,
      title: article.title,
      description: article.excerpt,
      publishedTime: article.dateKey,
      images: [{ url: article.image, alt: article.title }],
    },
  };
}

// Dates of the current year are shown without it, so a page kept from the old year is rebuilt within an hour of
// New Year even if nothing is saved in the admin.
export const revalidate = 3600;

export default async function ArticlePage({ params }: ArticlePageProps) {
  const found = await getArticleByAddress((await params).slug);
  if (!found) notFound();
  // An old address (the slug alone) moves to the current one, /jaunumi/<slug>-<id>.
  if (!found.isCurrentAddress) permanentRedirect(found.article.path);
  const { article } = found;
  const relatedArticles = await getRelatedArticles(article.slug, 3);
  const siteUrl = getSiteUrl();
  const structuredArticle = {
    "@context": "https://schema.org",
    "@type": "NewsArticle",
    "@id": `${siteUrl}${article.path}#article`,
    headline: article.title,
    description: article.excerpt,
    image: new URL(article.image, siteUrl).href,
    datePublished: article.dateKey,
    inLanguage: "lv-LV",
    articleSection: article.category,
    isPartOf: { "@id": `${siteUrl}/#website` },
    mainEntityOfPage: { "@type": "WebPage", "@id": `${siteUrl}${article.path}` },
    author: article.authorName ? { "@type": "Person", name: article.authorName } : { "@type": "SportsOrganization", "@id": `${siteUrl}/#organization`, name: "AFA Olaine", url: siteUrl },
    publisher: {
      "@type": "SportsOrganization",
      "@id": `${siteUrl}/#organization`,
      name: "AFA Olaine",
      url: siteUrl,
      logo: { "@type": "ImageObject", url: `${siteUrl}/afaolaine-logo.png` },
    },
  };

  return (
    <main className="min-h-screen bg-[#050505] text-white">
      <StructuredData data={structuredArticle} />
      <BreadcrumbData items={[
        { name: "Sākums", path: "/" },
        { name: "Jaunumi", path: "/jaunumi" },
        { name: article.title, path: article.path },
      ]} />
      <SiteHeader />
      <ArticlePageContent article={article} />
      <RelatedArticles articles={relatedArticles} />
      <SiteEnding />
    </main>
  );
}
