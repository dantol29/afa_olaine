import type { ReactNode } from "react";

import { RunAlert } from "@/components/admin/sync/run-alert";

// The lines of Ielāde → Vēsture that stand for more than one load, or for none.

const CARD_CLASS = "rounded-xl bg-white p-4 text-sm shadow-sm";

/** Loads in a row with nothing to report: one line that opens to them. `children` are their list items. */
export function QuietRuns({ summary, children }: { summary: string; children: ReactNode }) {
  return (
    <li className={CARD_CLASS}>
      <details>
        <summary className="cursor-pointer font-semibold text-club-navy">{summary}</summary>
        <ul className="mt-2 divide-y divide-slate-100 border-t border-slate-100">{children}</ul>
      </details>
    </li>
  );
}

/** A time when no load started. */
export function NoLoadsLine({ children }: { children: ReactNode }) {
  return <li className={CARD_CLASS}><RunAlert>{children}</RunAlert></li>;
}
