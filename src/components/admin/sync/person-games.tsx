"use client";

import { useState } from "react";

import { AdminDialog } from "@/components/admin/admin-dialog";
import { TEXT_LINK_CLASS } from "@/components/admin/text-link";
import type { PersonAppearance } from "@/lib/admin-sync/cards";
import { cn } from "@/lib/utils";

/** «arī N spēlēs» of a person's row: a quiet link to the games one answer covers, each with its page on the source. */
export function PersonGames({ name, text, games }: { name: string; text: string; games: readonly PersonAppearance[] }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button type="button" aria-haspopup="dialog" onClick={() => setOpen(true)} className={cn("ml-2 text-xs font-semibold text-fg-subtle", TEXT_LINK_CLASS)}>
        {text}
      </button>
      <AdminDialog open={open} title={`${name}: spēles (${games.length})`} onClose={() => setOpen(false)}>
        <ul className="divide-y divide-line">
          {games.map((game) => (
            <li key={game.gameId} className="py-2.5">
              <p className="break-words text-sm font-bold text-fg">{game.label}</p>
              <p className="break-words text-xs text-fg-subtle">{game.facts}</p>
              {game.page && (
                <p className="text-xs">
                  <a href={game.page.url} target="_blank" rel="noreferrer" className={cn("font-semibold text-brand", TEXT_LINK_CLASS)}>{game.page.label} ↗</a>
                </p>
              )}
            </li>
          ))}
        </ul>
      </AdminDialog>
    </>
  );
}
