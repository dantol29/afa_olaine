import type { Metadata } from "next";
import { cache } from "react";
import { notFound, permanentRedirect } from "next/navigation";

import { PlayerProfileContent } from "@/components/player-profile-content";
import { SiteEnding } from "@/components/site-ending";
import { SiteHeader } from "@/components/site-header";
import { pageMetadata } from "@/lib/page-metadata";
import { BreadcrumbData } from "@/components/breadcrumb-data";
import { StructuredData } from "@/components/structured-data";
import { webPageData } from "@/lib/web-page-data";
import { absoluteSiteUrl, getSiteUrl } from "@/lib/site-url";
import { playerProfilePath } from "@/lib/club-paths";
import { loadMergedPlayerId, loadPlayerProfile } from "@/lib/public-profile-data";

type PlayerPageProps = { params: Promise<{ id: string }> };

// A hidden player is "not found", like a missing one; one merged into another leads to that profile. Old /komanda/speletaji/<id> addresses are not redirected here:
// the translation gave players new numbers, so the old number would lead to another person.
const getPlayer = cache(async function getPlayer(idParam: string) {
  const id = Number(idParam);
  if (!Number.isSafeInteger(id) || id <= 0) return null;

  const player = await loadPlayerProfile(id);
  if (!player) {
    const survivor = await loadMergedPlayerId(id);
    if (survivor !== null) permanentRedirect(playerProfilePath(survivor));
    return null;
  }
  if (idParam !== String(player.id)) permanentRedirect(playerProfilePath(player.id));
  return player;
});

function describe(player: { name: string; position: string | null }) {
  return `${player.name} — ${player.position ?? "spēlētājs"}, AFA Olaine.`;
}

export async function generateMetadata({ params }: PlayerPageProps): Promise<Metadata> {
  const { id } = await params;
  const player = await getPlayer(id);
  if (!player) return { title: "Spēlētājs nav atrasts | AFA Olaine" };

  const path = playerProfilePath(player.id);
  return {
    ...pageMetadata({
      title: `${player.name} | AFA Olaine`,
      description: describe(player),
      path,
      image: player.photoUrl ?? undefined,
    }),
    openGraph: {
      type: "profile",
      locale: "lv_LV",
      siteName: "AFA Olaine",
      title: `${player.name} | AFA Olaine`,
      description: describe(player),
      url: path,
      images: [{ url: player.photoUrl ?? "/match-stadium.jpg", alt: player.name }],
    },
  };
}

export default async function PlayerPage({ params }: PlayerPageProps) {
  const { id } = await params;
  const player = await getPlayer(id);
  if (!player) notFound();

  const path = playerProfilePath(player.id);
  return (
    <main className="min-h-screen bg-[#050505] text-white">
      <StructuredData data={webPageData({
        type: "ProfilePage",
        name: player.name,
        path,
        mainEntity: {
          "@type": "Person",
          "@id": `${absoluteSiteUrl(path)}#person`,
          name: player.name,
          url: absoluteSiteUrl(path),
          image: player.photoUrl ? absoluteSiteUrl(player.photoUrl) : undefined,
          description: describe(player),
          memberOf: { "@id": `${getSiteUrl()}/#organization` },
        },
      })} />
      <BreadcrumbData items={[
        { name: "Sākums", path: "/" },
        { name: "Komanda", path: "/komanda" },
        { name: player.name, path },
      ]} />
      <SiteHeader />
      <PlayerProfileContent player={player} />
      <SiteEnding />
    </main>
  );
}
