import type { ReactNode } from "react";

import { cn } from "@/lib/utils";

// The one sign that something is being waited for. It takes the colour of the text around it, says nothing to a screen
// reader (the text beside it does) and stands still for a reader who asked for less motion.

export function Spinner({ className }: { className?: string }) {
  return (
    <span
      aria-hidden="true"
      className={cn("inline-block size-[1em] shrink-0 animate-spin rounded-full border-2 border-current border-r-transparent align-[-0.125em] motion-reduce:animate-none", className)}
    />
  );
}

/** A waiting text with the spinner before it. */
export function Busy({ children, className }: { children: ReactNode; className?: string }) {
  return <span className={className}><Spinner className="mr-1.5" />{children}</span>;
}
