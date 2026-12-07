import { getFutsalDescription } from "@/lib/site-settings";
import { sanitizeRichText } from "@/lib/rich-text";
import { pageMetadata } from "@/lib/page-metadata";

import { AcademyContent } from "@/components/academy-content";
import { InnerPageHero } from "@/components/inner-page-hero";
import { SiteEnding } from "@/components/site-ending";
import { SiteHeader } from "@/components/site-header";
import { getPublicFutsalTeams, toPublicTeamRosters } from "@/lib/public-team-data";
import { TEAM_FILTER_PARAM, firstSearchParam, type SearchParamValue } from "@/lib/url-state";

export const metadata = pageMetadata({
  title: "Futzāls | AFA Olaine",
  description: "Iepazīsti AFA Olaine futzāla komandas, to sastāvus un trenerus.",
  path: "/futzals",
});

export default async function FutsalPage({ searchParams }: { searchParams: Promise<Record<string, SearchParamValue>> }) {
  const params = await searchParams;
  const [teams, description] = await Promise.all([getPublicFutsalTeams(), getFutsalDescription()]);
  const futsalTeams = toPublicTeamRosters(teams);

  return (
    <main className="min-h-screen bg-[#050505] text-white">
      <SiteHeader />
      <InnerPageHero title="Futzāls" id="futsal-page-title" />
      <div className="pt-8 sm:pt-12">
        {description && (
          <div className="rich-page-content custom-page-body mx-auto w-[calc(100%-3rem)] max-w-[1500px] pb-6 text-white/85 md:w-[calc(100%-10rem)]" dangerouslySetInnerHTML={{ __html: sanitizeRichText(description) }} />
        )}
        <AcademyContent heading="Futzāla komandas" teams={futsalTeams} initialTeam={firstSearchParam(params[TEAM_FILTER_PARAM]) ?? null} />
      </div>
      <SiteEnding />
    </main>
  );
}
