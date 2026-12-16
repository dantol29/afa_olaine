import type { ReactNode } from "react";

/** The one note over data the public site never shows, so nobody types it expecting visitors to see it. */
export function InternalOnlyNote({ children, className = "" }: { children: ReactNode; className?: string }) {
  return (
    <p className={`max-w-2xl text-sm text-fg-subtle ${className}`}>
      <strong className="font-semibold text-brand">Tikai iekšējai uzskaitei:</strong> {children}
    </p>
  );
}
