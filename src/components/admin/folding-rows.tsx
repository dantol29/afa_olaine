"use client";

import { type ReactNode, useState } from "react";

import { cn } from "@/lib/utils";

/** A table row that opens the rows under it with the triangle before its name. One `tbody`, so the list search keeps
 *  them together. `title` and `cells` are the row's own, `children` the rows under it. */
export function FoldingRows({ search, label, title, cells, children }: {
  search: string;
  /** What the triangle opens, for a screen reader. */
  label: string;
  title: ReactNode;
  cells: ReactNode;
  children: ReactNode;
}) {
  const [open, setOpen] = useState(false);
  return (
    <tbody data-admin-search-item={search} className="border-b border-line-strong last:border-0">
      <tr className={cn(open && "bg-surface-raised")}>
        <td className="p-4 font-semibold text-fg">
          <div className="flex items-start gap-2">
            <button type="button" aria-expanded={open} aria-label={label} onClick={() => setOpen((value) => !value)} className="cursor-pointer text-xs text-fg-subtle hover:text-fg">
              {open ? "▼" : "▶"}
            </button>
            <div>{title}</div>
          </div>
        </td>
        {cells}
      </tr>
      {open && children}
    </tbody>
  );
}
