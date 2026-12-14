import { StructuredData } from "@/components/structured-data";
import { getPublicSiteSettings } from "@/lib/site-settings";
import { getSiteUrl } from "@/lib/site-url";
import { SiteEndingContent } from "@/components/site-ending-content";
import { getPartners } from "@/lib/partners-server";
import { SOCIAL_PROFILE_URLS } from "@/lib/social-links";

export async function SiteEnding() {
  const [partners, settings] = await Promise.all([getPartners(), getPublicSiteSettings()]);
  const siteUrl = getSiteUrl();
  const organization = {
    "@context": "https://schema.org",
    "@type": "SportsOrganization",
    "@id": `${siteUrl}/#organization`,
    name: "AFA Olaine",
    legalName: settings.legalName,
    url: siteUrl,
    logo: `${siteUrl}/afaolaine-logo.png`,
    sport: "Football",
    foundingDate: "2013",
    email: settings.email,
    telephone: settings.phone,
    address: {
      "@type": "PostalAddress",
      streetAddress: settings.legalAddress,
      addressLocality: "Olaine",
      addressCountry: "LV",
    },
    sameAs: SOCIAL_PROFILE_URLS,
  };

  return <><StructuredData data={organization} /><SiteEndingContent partners={partners} contactEmail={settings.email} /></>;
}
