import type { ReactNode } from "react";

// The frame of the style page. `data-guide` names a section, so it can be found (and photographed) on its own.

export function Section({ id, title, children }: { id: string; title: string; children: ReactNode }) {
  return (
    <section data-guide={id} className="mb-10 min-w-0">
      <h2 className="mb-4 border-b border-line-strong pb-2 text-lg font-extrabold text-fg">{title}</h2>
      <div className="flex flex-col gap-5">{children}</div>
    </section>
  );
}

/** One example: what it is and where in src it comes from. `inert`: its buttons, links and fields do nothing. */
export function Specimen({ name, source, preview = false, children }: {
  name: string;
  source: string;
  /** A public component: `admin-card-preview` gives it back the site's club colours, not the label above it. */
  preview?: boolean;
  children: ReactNode;
}) {
  return (
    <div className="min-w-0 rounded-xl bg-surface p-4 shadow-sm">
      <p className="text-sm font-semibold text-fg">{name}</p>
      <p className="mb-3 text-xs break-all text-fg-subtle">{source}</p>
      <div inert className={preview ? "admin-card-preview min-w-0 overflow-x-auto" : "min-w-0 overflow-x-auto"}>{children}</div>
    </div>
  );
}
