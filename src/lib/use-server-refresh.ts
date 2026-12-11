"use client";

import { useRouter } from "next/navigation";
import { useEffect, useTransition } from "react";

/** For a page that loads only a part of its list, chosen by the URL: `missing` names the part the address asks for
 *  and the page does not have, null when it has it. Each new missing part asks the server to render the page again, so
 *  the latest choice wins. Returns true until the page has what is shown. One rule for a click, the Back button and a
 *  shared link. */
export function useServerRefresh(missing: number | null): boolean {
  const router = useRouter();
  const [isPending, startTransition] = useTransition();
  useEffect(() => {
    if (missing !== null) startTransition(() => router.refresh());
  }, [missing, router]);
  return missing !== null || isPending;
}
