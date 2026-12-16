"use client";

import { Search, X } from "lucide-react";
import { type ReactNode, useContext, useEffect, useId, useState } from "react";

import { CountLabel } from "@/components/admin/count-label";
import { ListSearchContext } from "@/components/admin/order-contexts";
import { foldText } from "@/lib/fold-text";

export function AdminSearch({ placeholder = "Meklēt…", help, note }: {
  placeholder?: string;
  /** The «?» beside the field. */
  help?: ReactNode;
  /** A grey line under the field: what the search does not look at. */
  note?: string;
}) {
  const [query, setQuery] = useState("");
  const [matches, setMatches] = useState<{ shown: number; all: number } | null>(null);
  const id = useId();
  const reportSearch = useContext(ListSearchContext);
  const isSearching = query.trim() !== "";
  useEffect(() => {
    reportSearch?.(isSearching);
    return () => reportSearch?.(false);
  }, [reportSearch, isSearching]);

  function applySearch(value: string) {
    setQuery(value);
    const needle = foldText(value.trim());
    const items = Array.from(document.querySelectorAll<HTMLElement>("[data-admin-search-item]"));

    let visible = 0;
    for (const item of items) {
      const match = !needle || foldText(item.dataset.adminSearchItem ?? item.textContent ?? "").includes(needle);
      item.hidden = !match;
      if (match) visible += 1;
    }

    for (const group of document.querySelectorAll<HTMLElement>("[data-admin-search-group]")) {
      const groupItems = Array.from(group.querySelectorAll<HTMLElement>("[data-admin-search-item]"));
      // While searching, a group with nothing found (an empty one too) steps out of the way.
      group.hidden = Boolean(needle) && groupItems.every((item) => item.hidden);
      // A folded group opens while something in it is found, and folds again when the field is cleared.
      if (group instanceof HTMLDetailsElement) {
        if (needle) {
          group.dataset.wasOpen ??= String(group.open);
          group.open = !group.hidden;
        } else if (group.dataset.wasOpen !== undefined) {
          group.open = group.dataset.wasOpen === "true";
          delete group.dataset.wasOpen;
        }
      }
    }

    setMatches(items.length > 0 ? { shown: visible, all: items.length } : null);
  }

  return (
    <div className="mb-5">
      <label htmlFor={id} className="sr-only">Meklēt ierakstos</label>
      <div className="flex items-center gap-1">
        <div className="relative w-full max-w-md">
          <Search aria-hidden="true" className="pointer-events-none absolute top-1/2 left-3.5 size-4 -translate-y-1/2 text-fg-subtle" />
          <input
            id={id}
            type="search"
            value={query}
            onChange={(event) => applySearch(event.target.value)}
            placeholder={placeholder}
            className="h-control-md w-full rounded-xl border border-line-strong bg-surface pr-11 pl-10 text-sm text-fg shadow-sm outline-none placeholder:text-fg-subtle focus:border-fg/30 focus:ring-2 focus:ring-fg/10 [&::-webkit-search-cancel-button]:appearance-none"
          />
          {query && (
            <button type="button" onClick={() => applySearch("")} aria-label="Notīrīt meklēšanu" className="absolute top-1/2 right-1.5 flex size-control-md -translate-y-1/2 items-center justify-center rounded-lg text-fg-subtle hover:bg-surface-hover hover:text-fg">
              <X className="size-4" />
            </button>
          )}
        </div>
        {help}
      </div>
      {note && <p className="mt-1 text-xs text-fg-subtle">{note}</p>}
      {/* The heading keeps counting everything; this says how many of them the search left. */}
      {query && matches !== null && matches.shown > 0 && (
        <p role="status" className="mt-2 text-sm text-fg-subtle"><CountLabel label="Atrasti" count={matches.shown} total={matches.all} /></p>
      )}
      {query && matches?.shown === 0 && (
        <p role="status" className="mt-3 rounded-xl bg-surface p-5 text-center text-sm text-fg-subtle shadow-sm">
          Nekas netika atrasts.
        </p>
      )}
    </div>
  );
}
