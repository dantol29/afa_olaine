import type { ReactNode } from "react";

import { cn } from "@/lib/utils";

const COLUMNS = {
  narrow: "xl:grid-cols-[28rem_minmax(0,26rem)]",
  /** For a form with fields side by side (a game's). */
  wide: "xl:grid-cols-[minmax(0,38rem)_minmax(16rem,26rem)]",
};

/** An admin form with the public card it will produce: beside the form on wide screens, under it on narrow ones.
 *  The card does not follow the scroll: the admin main area scrolls sideways for wide tables, which stops sticky. */
export function FormWithPreview({ form, preview, formWidth = "narrow" }: { form: ReactNode; preview: ReactNode; formWidth?: keyof typeof COLUMNS }) {
  return (
    <div className={cn("grid grid-cols-[minmax(0,1fr)] items-start gap-10", COLUMNS[formWidth])}>
      {form}
      <aside aria-label="Priekšskatījums" className="max-w-md">
        <h2 className="mb-3 text-sm font-semibold text-slate-500">Kā izskatīsies vietnē</h2>
        <div className="admin-card-preview">{preview}</div>
      </aside>
    </div>
  );
}
