import { SiteFooter } from "@/components/site-footer";
import { SponsorShowcase, type Sponsor } from "@/components/sponsor-showcase";

export function SiteEndingContent({ partners, contactEmail }: { partners: Sponsor[]; contactEmail: string }) {
  return (
    <>
      <SponsorShowcase partners={partners} contactEmail={contactEmail} />
      <SiteFooter />
    </>
  );
}
