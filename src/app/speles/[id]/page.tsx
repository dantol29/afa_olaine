import type { Metadata } from "next";
import { notFound } from "next/navigation";

import { GamePageContent } from "@/components/game-page-content";
import { SiteEnding } from "@/components/site-ending";
import { SiteHeader } from "@/components/site-header";
import { formatFullDate } from "@/lib/date-display";
import { loadGamePage } from "@/lib/game-page-server";

// A page of one game, opened from the admin only: nothing on the site links to it, it is not in the sitemap or the site
// search, and search engines are asked to skip it. robots.txt does not forbid it on purpose: a crawler that may not
// fetch the page would never see "noindex".

type GamePageProps = { params: Promise<{ id: string }> };

// Read on every request: the admin edits the protocol by hand, and the page is seen by a few people.
export const dynamic = "force-dynamic";

const parseGameId = (id: string) => (/^[1-9]\d{0,9}$/.test(id) ? Number(id) : null);

export async function generateMetadata({ params }: GamePageProps): Promise<Metadata> {
  const id = parseGameId((await params).id);
  const game = id === null ? null : await loadGamePage(id);
  return {
    title: game ? `${game.home.name} — ${game.away.name}, ${formatFullDate(game.date)} | AFA Olaine` : "Spēle nav atrasta | AFA Olaine",
    robots: { index: false, follow: false },
  };
}

export default async function GamePage({ params }: GamePageProps) {
  const id = parseGameId((await params).id);
  const game = id === null ? null : await loadGamePage(id);
  if (!game) notFound();
  return (
    <main className="min-h-screen bg-page text-white">
      <SiteHeader />
      <GamePageContent game={game} />
      <SiteEnding />
    </main>
  );
}
