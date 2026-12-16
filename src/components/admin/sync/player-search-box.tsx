"use client";

import { useState } from "react";

import type { PickablePlayer } from "@/lib/admin-sync/player-search";
import { searchPlayers } from "@/lib/admin-sync/player-search";
import { formatIsoBirthdate } from "@/lib/birthdate";

const playerText = (player: PickablePlayer) => [player.name, player.birthdate && formatIsoBirthdate(player.birthdate)].filter(Boolean).join(" · ");

/** Picks any player by name, for a question whose own list lacks the right one. */
export function PlayerSearchBox({ players, rowName, onPick, onCancel }: {
  players: readonly PickablePlayer[]; rowName: string; onPick: (playerId: number) => void; onCancel: () => void;
}) {
  const [query, setQuery] = useState("");
  const found = searchPlayers(players, rowName, query);
  return (
    <div className="w-full min-w-0">
      <div className="flex items-center gap-2">
        <input
          type="search" autoFocus value={query} onChange={(event) => setQuery(event.target.value)}
          onKeyDown={(event) => { if (event.key === "Escape") onCancel(); }}
          aria-label={`Meklēt spēlētāju: ${rowName}`} placeholder="vārds vai uzvārds"
          className="w-full min-w-0 rounded-lg border border-line-strong px-2 py-1.5 text-sm text-fg outline-none focus:border-brand"
        />
        <button type="button" onClick={onCancel} className="shrink-0 text-xs font-semibold text-brand underline">Atcelt</button>
      </div>
      <ul className="mt-1 divide-y divide-line rounded-lg border border-line-strong">
        {found.map((player) => (
          <li key={player.id}>
            <button type="button" onClick={() => onPick(player.id)} className="w-full px-2 py-1.5 text-left text-sm text-fg hover:bg-surface-hover">{playerText(player)}</button>
          </li>
        ))}
        {found.length === 0 && <li className="px-2 py-1.5 text-xs text-fg-subtle">{query ? "Nav atrasts." : "Ierakstiet vārdu."}</li>}
      </ul>
    </div>
  );
}
