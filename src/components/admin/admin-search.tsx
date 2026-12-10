"use client";

import { Search, X } from "lucide-react";
import { useId, useState } from "react";

import { CountLabel } from "@/components/admin/count-label";

function normalize(value: string) {
  return value
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLocaleLowerCase("lv");
}

export function AdminSearch({ placeholder = "Meklēt…" }: { placeholder?: string }) {
  const [query, setQuery] = useState("");
  const [matches, setMatches] = useState<{ shown: number; all: number } | null>(null);
  const id = useId();

  function applySearch(value: string) {
    setQuery(value);
    const needle = normalize(value.trim());
    const items = Array.from(document.querySelectorAll<HTMLElement>("[data-admin-search-item]"));

    let visible = 0;
    for (const item of items) {
      const match = !needle || normalize(item.dataset.adminSearchItem ?? item.textContent ?? "").includes(needle);
      item.hidden = !match;
      if (match) visible += 1;
    }

    for (const group of document.querySelectorAll<HTMLElement>("[data-admin-search-group]")) {
      const groupItems = Array.from(group.querySelectorAll<HTMLElement>("[data-admin-search-item]"));
      group.hidden = groupItems.length > 0 && groupItems.every((item) => item.hidden);
    }

    setMatches(items.length > 0 ? { shown: visible, all: items.length } : null);
  }

  return (
    <div className="mb-5">
      <label htmlFor={id} className="sr-only">Meklēt ierakstos</label>
      <div className="relative max-w-md">
        <Search aria-hidden="true" className="pointer-events-none absolute top-1/2 left-3.5 size-4 -translate-y-1/2 text-slate-400" />
        <input
          id={id}
          type="search"
          value={query}
          onChange={(event) => applySearch(event.target.value)}
          placeholder={placeholder}
          className="h-11 w-full rounded-xl border border-slate-200 bg-white pr-11 pl-10 text-sm text-club-navy shadow-sm outline-none placeholder:text-slate-400 focus:border-club-navy/30 focus:ring-2 focus:ring-club-navy/10"
        />
        {query && (
          <button type="button" onClick={() => applySearch("")} aria-label="Notīrīt meklēšanu" className="absolute top-1/2 right-1.5 flex size-8 -translate-y-1/2 items-center justify-center rounded-lg text-slate-400 hover:bg-slate-100 hover:text-club-navy">
            <X className="size-4" />
          </button>
        )}
      </div>
      {/* The heading keeps counting everything; this says how many of them the search left. */}
      {query && matches !== null && matches.shown > 0 && (
        <p role="status" className="mt-2 text-sm text-slate-400"><CountLabel label="Atrasti" count={matches.shown} total={matches.all} /></p>
      )}
      {query && matches?.shown === 0 && (
        <p role="status" className="mt-3 rounded-xl bg-white p-5 text-center text-sm text-slate-400 shadow-sm">
          Nekas netika atrasts.
        </p>
      )}
    </div>
  );
}
