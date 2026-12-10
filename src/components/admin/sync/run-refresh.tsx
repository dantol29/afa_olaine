"use client";

import { useRouter } from "next/navigation";
import { useEffect } from "react";

// Reloads the run's page while the run is going; the page stops rendering this when the run is over.

const REFRESH_MS = 2000;

/** Marks the page that reloads itself, so the menu does not read its numbers again at every reload. */
export const RUN_GOING_ATTRIBUTE = "data-run-going";

export function RunRefresh() {
  const router = useRouter();
  useEffect(() => {
    const timer = setInterval(() => router.refresh(), REFRESH_MS);
    return () => clearInterval(timer);
  }, [router]);
  return <span hidden {...{ [RUN_GOING_ATTRIBUTE]: "" }} />;
}
