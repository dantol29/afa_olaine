import type { Metadata } from "next";
import { pageMetadata } from "@/lib/page-metadata";
import { notFound, redirect } from "next/navigation";
import { getMovedClubPageSlug, getPublishedClubPage } from "@/lib/club-pages-server";
import { sanitizeRichText } from "@/lib/rich-text";
import { SiteHeader } from "@/components/site-header";
import { ClubPageContent } from "@/components/club-page-content";
import { SiteEnding } from "@/components/site-ending";
import { StructuredData } from "@/components/structured-data";
import { webPageData } from "@/lib/web-page-data";

type PageProps = { params: Promise<{ slug: string }> };

async function getPage(params: PageProps["params"]) {
  const { slug } = await params;
  const page = await getPublishedClubPage(slug);
  if (!page) {
    // A renamed page: its old address leads to the new one. Not "permanent": the admin may rename it back, and a
    // browser that remembered the first move would then go round in circles.
    const moved = await getMovedClubPageSlug(slug);
    if (moved) redirect(`/klubs/${encodeURIComponent(moved)}`);
    notFound();
  }
  return page;
}

export async function generateMetadata({ params }: PageProps): Promise<Metadata> {
  const page = await getPage(params);
  return pageMetadata({
    title: `${page.title} | AFA Olaine`,
    description: page.description,
    path: `/klubs/${encodeURIComponent(page.slug)}`,
    image: page.media.photos[0]?.src,
  });
}

export default async function CustomClubPage({ params }: PageProps) {
  const page = await getPage(params);
  return <main className="min-h-screen bg-[#050505] text-white">
    <StructuredData data={webPageData({ name: page.title, description: page.description, path: `/klubs/${encodeURIComponent(page.slug)}`, dateModified: new Date(page.updatedAt).toISOString() })} />
    <SiteHeader />
    <ClubPageContent title={page.title} description={page.description} bodyHtml={sanitizeRichText(page.body)} media={page.media} />
    <SiteEnding />
  </main>;
}
