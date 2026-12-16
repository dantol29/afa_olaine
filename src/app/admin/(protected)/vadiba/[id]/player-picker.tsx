"use client";

import { useRef, useState } from "react";

import { useAnnounceInput } from "@/components/admin/form-changes";
import { HelpTip } from "@/components/admin/help-tip";

import { foldForSearch } from "@/lib/admin-suggestions";

// "Tas pats spēlētājs": search the players by name and pick the one this person also is. Birthdates are shown to
// tell namesakes apart, players with this person's name come first, and a player already linked to someone else is
// greyed (the save would refuse him). The choice goes to the form as `playerId`.

export type PlayerChoice = { id: number; name: string; birthdate: string; sameName: boolean; takenByOther: boolean };

/** Enough to find a person by a few letters; the rest is narrowed by typing. */
const MAX_SHOWN = 12;

export function PlayerPicker({ players, initialId }: { players: PlayerChoice[]; initialId: number | null }) {
  const [selectedId, setSelectedId] = useState<number | null>(initialId);
  const [query, setQuery] = useState("");
  const selected = players.find((player) => player.id === selectedId) ?? null;
  const input = useRef<HTMLInputElement>(null);
  useAnnounceInput(input, selectedId);
  const folded = foldForSearch(query.trim());
  const matches = (folded ? players.filter((player) => foldForSearch(player.name).includes(folded)) : players.filter((player) => player.sameName))
    .slice(0, MAX_SHOWN);

  return (
    <div className="mt-4">
      <span className="block text-sm font-semibold text-fg">Tas pats spēlētājs (nav <span className="whitespace-nowrap">obligāts) <HelpTip topic="staff.samePlayer" label="Tas pats spēlētājs" /></span></span>
      <input ref={input} type="hidden" name="playerId" value={selectedId ?? ""} data-change-label="Tas pats spēlētājs" data-change-text={selected?.name} />
      {selected ? (
        <div className="mt-1.5 flex items-center justify-between gap-3 rounded-lg border border-line-strong px-3 py-2 text-sm text-fg">
          <span>{selected.name} <span className="text-fg-subtle">({selected.birthdate})</span></span>
          <button type="button" onClick={() => setSelectedId(null)} className="text-xs font-semibold text-brand hover:underline">
            Noņemt saiti
          </button>
        </div>
      ) : (
        <>
          <input
            type="search"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="Meklēt spēlētāju pēc vārda…"
            aria-label="Meklēt spēlētāju"
            className="mt-1.5 w-full rounded-lg border border-line-strong px-3 py-2 text-sm text-fg outline-none focus:border-brand"
          />
          {matches.length > 0 && (
            <ul className="mt-1 overflow-hidden rounded-lg border border-line-strong bg-surface text-sm">
              {matches.map((player) => (
                <li key={player.id}>
                  <button
                    type="button"
                    disabled={player.takenByOther}
                    onClick={() => setSelectedId(player.id)}
                    className="flex w-full items-center justify-between gap-3 px-3 py-2 text-left text-fg hover:bg-field disabled:cursor-not-allowed disabled:text-fg-subtle"
                  >
                    <span>
                      {player.name} <span className="text-fg-subtle">({player.birthdate})</span>
                    </span>
                    {player.sameName && !player.takenByOther && <span className="text-xs font-semibold text-brand">tāds pats vārds</span>}
                    {player.takenByOther && <span className="text-xs">jau saistīts ar citu</span>}
                  </button>
                </li>
              ))}
            </ul>
          )}
        </>
      )}
      <p className="mt-1 text-xs text-fg-subtle">Ja vārds vai dzimšanas datums atšķiras, kartītē parādās atgādinājums; nekas netiek labots automātiski.</p>
    </div>
  );
}
