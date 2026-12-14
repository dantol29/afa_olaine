import type { ReactNode } from "react";

import { TextLink } from "@/components/admin/text-link";

/** A connection's name in a list: it opens the entry's «Avoti», where the connection lives. Plain text without one. */
export function ConnectionLink({ entryId, children, className }: { entryId: number | undefined; children: ReactNode; className?: string }) {
  if (entryId === undefined) return <span className={className}>{children}</span>;
  return <TextLink href={`/admin/cempionati/pieteikums/${entryId}?tab=avoti`} className={className}>{children}</TextLink>;
}
