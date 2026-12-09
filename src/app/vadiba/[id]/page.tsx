import type { Metadata } from "next";
import { cache } from "react";
import { notFound, permanentRedirect } from "next/navigation";

import { BreadcrumbData } from "@/components/breadcrumb-data";
import { StaffProfileContent } from "@/components/player-profile-content";
import { SiteEnding } from "@/components/site-ending";
import { SiteHeader } from "@/components/site-header";
import { StructuredData } from "@/components/structured-data";
import { staffProfilePath } from "@/lib/club-paths";
import { pageMetadata } from "@/lib/page-metadata";
import { loadStaffProfile } from "@/lib/public-profile-data";
import { absoluteSiteUrl, getSiteUrl } from "@/lib/site-url";
import { webPageData } from "@/lib/web-page-data";

type StaffPageProps = { params: Promise<{ id: string }> };

// A hidden person is "not found". Old /komanda/treneri/<id> addresses are not redirected here: the translation gave
// staff new numbers, so the old number would lead to another person.
const getStaff = cache(async function getStaff(idParam: string) {
  const id = Number(idParam);
  if (!Number.isSafeInteger(id) || id <= 0) return null;

  const person = await loadStaffProfile(id);
  if (!person) return null;
  if (idParam !== String(person.id)) permanentRedirect(staffProfilePath(person.id));
  return person;
});

function describe(person: { name: string; mainRole: string | null }) {
  return person.mainRole ? `${person.name} — ${person.mainRole}, AFA Olaine.` : `${person.name}, AFA Olaine.`;
}

export async function generateMetadata({ params }: StaffPageProps): Promise<Metadata> {
  const { id } = await params;
  const person = await getStaff(id);
  if (!person) return { title: "Persona nav atrasta | AFA Olaine" };

  const path = staffProfilePath(person.id);
  return {
    ...pageMetadata({
      title: `${person.name} | AFA Olaine`,
      description: describe(person),
      path,
      image: person.photoUrl ?? undefined,
    }),
    openGraph: {
      type: "profile",
      locale: "lv_LV",
      siteName: "AFA Olaine",
      title: `${person.name} | AFA Olaine`,
      description: describe(person),
      url: path,
      images: [{ url: person.photoUrl ?? "/match-stadium.jpg", alt: person.name }],
    },
  };
}

export default async function StaffPage({ params }: StaffPageProps) {
  const { id } = await params;
  const person = await getStaff(id);
  if (!person) notFound();

  const path = staffProfilePath(person.id);
  return (
    <main className="min-h-screen bg-[#050505] text-white">
      <StructuredData data={webPageData({
        type: "ProfilePage",
        name: person.name,
        path,
        mainEntity: {
          "@type": "Person",
          "@id": `${absoluteSiteUrl(path)}#person`,
          name: person.name,
          url: absoluteSiteUrl(path),
          image: person.photoUrl ? absoluteSiteUrl(person.photoUrl) : undefined,
          jobTitle: person.mainRole ?? undefined,
          memberOf: { "@id": `${getSiteUrl()}/#organization` },
        },
      })} />
      <BreadcrumbData items={[
        { name: "Sākums", path: "/" },
        { name: "Komanda", path: "/komanda" },
        { name: person.name, path },
      ]} />
      <SiteHeader />
      <StaffProfileContent person={person} />
      <SiteEnding />
    </main>
  );
}
