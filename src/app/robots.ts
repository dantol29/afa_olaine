import type { MetadataRoute } from "next";

import { getSiteUrl } from "@/lib/site-url";

export default function robots(): MetadataRoute.Robots {
  return {
    rules: {
      userAgent: "*",
      allow: "/",
      // Team calendar feeds are for phones, not search results; the /kalendars page itself is public.
      disallow: ["/admin", "/api", "/kalendars/komanda"],
    },
    sitemap: `${getSiteUrl()}/sitemap.xml`,
  };
}
