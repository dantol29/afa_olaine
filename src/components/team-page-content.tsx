"use client";

import { TeamRosterRail } from "@/components/team-roster-rail";
import { staffProfilePath } from "@/lib/club-paths";
import { STAFF_TAB_URL_VALUE, TEAM_TAB_PARAM, type TeamTab } from "@/lib/team-page";
import { useUrlParam } from "@/lib/use-url-param";
import { replaceSearchParam } from "@/lib/url-state";

type TeamPagePlayer = {
  id: number;
  name: string;
  number: number | null;
  position: string | null;
  photoUrl: string | null;
};

type TeamPagePlayerGroup = {
  label: string;
  players: TeamPagePlayer[];
};

/** A staff member with the role held in this team; the licence is in the profile description, not on the card. */
type TeamPageCoach = {
  id: number;
  name: string;
  role: string;
  photoUrl: string | null;
};

export function TeamPageContent({ playerGroups, coaches, initialTab = "players" }: { playerGroups: TeamPagePlayerGroup[]; coaches: TeamPageCoach[]; initialTab?: TeamTab }) {
  const tabParam = useUrlParam(TEAM_TAB_PARAM, initialTab === "staff" ? STAFF_TAB_URL_VALUE : null);
  const activeTab: TeamTab = tabParam === STAFF_TAB_URL_VALUE ? "staff" : "players";

  function selectTab(tab: TeamTab) {
    replaceSearchParam(TEAM_TAB_PARAM, tab === "staff" ? STAFF_TAB_URL_VALUE : null);
  }

  return (
    <section className="bg-page pb-20 pt-6 sm:pt-8 xl:pb-28">
      <div className="w-full">
        <div role="tablist" aria-label="Komandas saturs" className="mx-auto mb-8 grid grid-cols-2 gap-2 sm:mb-10 sm:flex sm:gap-3 w-[calc(100%-3rem)] max-w-[1500px] md:w-[calc(100%-10rem)]">
          <button id="players-tab" type="button" role="tab" aria-selected={activeTab === "players"} aria-controls="players-panel" onClick={() => selectTab("players")} className={`min-h-control-xl px-4 py-3 font-heading text-display-18 font-semibold uppercase leading-none transition-colors sm:px-7 sm:text-display-20 ${activeTab === "players" ? "bg-white text-on-brand" : "border border-white/40 text-white hover:border-white"}`}>
            Spēlētāji
          </button>
          <button id="staff-tab" type="button" role="tab" aria-selected={activeTab === "staff"} aria-controls="staff-panel" onClick={() => selectTab("staff")} className={`min-h-control-xl px-4 py-3 font-heading text-display-18 font-semibold uppercase leading-none transition-colors sm:px-7 sm:text-display-20 ${activeTab === "staff" ? "bg-white text-on-brand" : "border border-white/40 text-white hover:border-white"}`}>
            Treneri
          </button>
        </div>

          <div hidden={activeTab !== "players"} id="players-panel" role="tabpanel" aria-labelledby="players-tab" className="site-panel-enter [&>section:first-child]:pt-0">
            {playerGroups.map((group) => (
              <TeamRosterRail
                key={group.label}
                title={group.label}
                sectionId={`role-${group.label}`}
                showViewAll={false}
                players={group.players.map((player) => ({
                  id: player.id,
                  name: player.name,
                  number: player.number,
                  position: player.position ?? "Spēlētājs",
                  imageUrl: player.photoUrl,
                }))}
              />
            ))}
          </div>
          <div hidden={activeTab !== "staff"} id="staff-panel" role="tabpanel" aria-labelledby="staff-tab" className="site-panel-enter [&>section:first-child]:pt-0">
            <TeamRosterRail
              title="Treneri"
              sectionId="coaches"
              showViewAll={false}
              profilePath={staffProfilePath}
              players={coaches.map((coach) => ({
                id: coach.id,
                name: coach.name,
                number: null,
                position: coach.role,
                imageUrl: coach.photoUrl,
              }))}
            />
          </div>
      </div>
    </section>
  );
}
