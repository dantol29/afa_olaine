"use client";

import { type ReactNode, useEffect, useRef, useState } from "react";

import { cn } from "@/lib/utils";

// The frame of an admin table. On a narrow screen the table scrolls sideways inside it, so the page, its filters and
// buttons stay put; while there are columns out of sight, a bar and «vēl kolonnas» above it say so and the right edge
// is shaded. «?» popups and windows are drawn outside the frame, so it does not cut them off.

/** The least width a table keeps, so its columns are scrolled to rather than squeezed into a word per line. Not for an
 *  empty table, whose one message would be centred out of sight. */
const SIZES = {
  /** A few short columns: as narrow as its words allow. */
  plain: "",
  list: "[&>table:has(td+td)]:min-w-[36rem]",
  wide: "[&>table:has(td+td)]:min-w-[46rem]",
} as const;
/** Widths are fractions of a pixel on some screens: a difference this small is not a hidden column. */
const SLACK = 2;

type Shown = { start: number; share: number };

export function TableScroll({ size = "list", children }: { size?: keyof typeof SIZES; children: ReactNode }) {
  const frame = useRef<HTMLDivElement>(null);
  /** Null while the whole table fits. */
  const [shown, setShown] = useState<Shown | null>(null);
  const measure = () => {
    const box = frame.current;
    if (!box) return;
    setShown(box.scrollWidth - box.clientWidth <= SLACK
      ? null
      : { start: box.scrollLeft / box.scrollWidth, share: box.clientWidth / box.scrollWidth });
  };
  useEffect(() => {
    const box = frame.current;
    if (!box) return;
    // Also called once on observing, which is the first measure.
    const observer = new ResizeObserver(measure);
    observer.observe(box);
    if (box.firstElementChild) observer.observe(box.firstElementChild);
    return () => observer.disconnect();
  }, []);
  const isAtEnd = shown !== null && shown.start + shown.share > 0.995;

  return (
    <div className="min-w-0">
      {shown && (
        <div aria-hidden="true" className="mb-2 flex items-center gap-3">
          <span className="h-1 flex-1 bg-surface-strong">
            <span className="block h-full bg-brand text-on-brand" style={{ width: `${shown.share * 100}%`, marginLeft: `${shown.start * 100}%` }} />
          </span>
          <span className="text-xs font-semibold text-brand">{isAtEnd ? "← vēl kolonnas" : "vēl kolonnas →"}</span>
        </div>
      )}
      <div className="relative">
        <div
          ref={frame}
          onScroll={measure}
          // Reachable by keyboard only when there is something to scroll.
          {...(shown && { tabIndex: 0, role: "region", "aria-label": "Tabula, ritināma uz sāniem" })}
          className={cn("@container overflow-x-auto focus-visible:outline-2 focus-visible:outline-brand", SIZES[size])}
        >
          {children}
        </div>
        {shown && !isAtEnd && <div aria-hidden="true" className="pointer-events-none absolute inset-y-0 right-0 w-8 bg-gradient-to-l from-black/80 to-transparent" />}
      </div>
    </div>
  );
}
