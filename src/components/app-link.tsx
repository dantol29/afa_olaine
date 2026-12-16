import Link from "next/link";
import type { ComponentProps } from "react";

/** The one link of the site: it never prefetches its target.
 *  Next.js prefetches every visible link, and in the admin repeats it after each save. A page shows dozens of links
 *  (menu, lists, names), so it sent bursts of requests, and the host's flood protection then refused every request
 *  from that address for about 30 seconds — Apache answers 403, and its error page /403.shtml is passed to the site,
 *  which shows it as 404. Without prefetching a page opens a fraction of a second later. */
export function AppLink(props: Omit<ComponentProps<typeof Link>, "prefetch">) {
  return <Link {...props} prefetch={false} />;
}
