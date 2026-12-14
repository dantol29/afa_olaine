import { AnnoBanner } from "@/components/anno-banner";
import { LeagueStandingsRail } from "@/components/league-standings-rail";
import { leagueCardRows } from "@/lib/league-standings-cards";
import { getLeagueStandingsForDisplay } from "@/lib/league-standings-server";

export async function LeagueStandingsSection() {
  const leagues = await getLeagueStandingsForDisplay();
  const league = leagues.find((item) => item.isMainLeague && item.standings.length > 0);

  return (
    <section aria-label={league ? undefined : "Anno 2013"} aria-labelledby={league ? "league-table-heading" : undefined} className="overflow-hidden bg-[#050505] pb-5 pt-2 text-white xl:pb-8 xl:pt-4">
      <div className="mx-auto w-[calc(100%-3rem)] max-w-[1500px] md:w-[calc(100%-10rem)]">
        <AnnoBanner />
      </div>
      {league && <LeagueStandingsRail url={league.url} standings={leagueCardRows(league.standings)} />}
    </section>
  );
}
