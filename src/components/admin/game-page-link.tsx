import { ExternalLink } from "lucide-react";

import { TEXT_LINK_CLASS } from "@/components/admin/text-link";
import { cn } from "@/lib/utils";

// The way from the admin to a game's public page, which nothing on the site links to. It opens in a new tab.

export const gamePagePath = (gameId: number) => `/speles/${gameId}`;

/** The icon of a list row, next to "Kopēt". */
export function GamePageRowLink({ gameId, label }: { gameId: number; label: string }) {
  return (
    <a
      href={gamePagePath(gameId)}
      target="_blank"
      rel="noreferrer"
      aria-label={label}
      title="Atvērt spēles lapu"
      className="flex size-control-md items-center justify-center rounded-lg text-fg transition hover:bg-field"
    >
      <ExternalLink className="h-4 w-4" />
    </a>
  );
}

/** The text link of the game's card. */
export function GamePageTextLink({ gameId }: { gameId: number }) {
  return (
    <a href={gamePagePath(gameId)} target="_blank" rel="noreferrer" className={cn("text-sm font-semibold text-brand", TEXT_LINK_CLASS)}>
      Atvērt spēles lapu
    </a>
  );
}
