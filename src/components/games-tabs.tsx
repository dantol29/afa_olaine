"use client";

import { useRef, useState } from "react";

import { EventCard } from "./event-card";
import { MatchCard, type MatchCardGame } from "./match-card";
import { TeamFilterSelect } from "./team-filter-select";
import { YearFilterSelect } from "./year-filter-select";
import { PAST_YEAR_PARAM, filterScheduleByTeam, parseScheduleTeamParam, yearsOfTeam, pickPastYear, type YearTeams, type ScheduleEntry, type ScheduleFilterTeam, type ScheduleGameFields } from "@/lib/schedule";
import { TEAM_FILTER_PARAM, replaceSearchParam } from "@/lib/url-state";
import { useServerRefresh } from "@/lib/use-server-refresh";
import { useUrlParam } from "@/lib/use-url-param";

export type ScheduleCardGame = MatchCardGame & ScheduleGameFields & { homeBorderStripe: string; awayBorderStripe: string };
export type ScheduleCardEntry = ScheduleEntry<ScheduleCardGame>;

export function ScheduleCard({ entry, eventBorderStripe = "" }: { entry: ScheduleCardEntry; eventBorderStripe?: string }) {
  if (entry.kind === "event") return <EventCard event={entry.event} borderStripe={eventBorderStripe} />;
  const { homeBorderStripe, awayBorderStripe, ...game } = entry.game;
  return <MatchCard game={game} homeBorderStripe={homeBorderStripe} awayBorderStripe={awayBorderStripe} compact />;
}

/** Games of /speles. The selected team (`?komanda=<team id>`) and the year of the past games (`?gads=`) live in the
 *  URL; the initial values are the server-parsed ones so a link or refresh renders the same selection without a flash.
 *  `past` holds the games of `year` only: another year is loaded from the server. A link with a year opens the past
 *  games. */
export function GamesTabs({ upcoming, past, teams, teamOptions, pastYears, year, initialTeam, initialYear }: {
  upcoming: ScheduleCardEntry[];
  past: ScheduleCardEntry[];
  teams: ScheduleFilterTeam[];
  teamOptions: ScheduleFilterTeam[];
  pastYears: YearTeams[];
  year: number | null;
  initialTeam: string | null;
  initialYear: string | null;
}) {
  const [view, setView] = useState<"upcoming" | "past">(initialYear !== null || upcoming.length === 0 ? "past" : "upcoming");
  const listRef = useRef<HTMLElement>(null);
  const teamId = parseScheduleTeamParam(useUrlParam(TEAM_FILTER_PARAM, initialTeam), teams);
  const teamName = teams.find((team) => team.id === teamId)?.name;
  const years = yearsOfTeam(pastYears, teamId);
  const yearParam = useUrlParam(PAST_YEAR_PARAM, initialYear);
  const shownYear = pickPastYear(years, yearParam);
  const isLoading = useServerRefresh(shownYear === year ? null : shownYear);
  const olderYear = years.find((item) => shownYear !== null && item < shownYear);

  function selectView(next: "upcoming" | "past") {
    setView(next);
    replaceSearchParam(PAST_YEAR_PARAM, next === "past" && shownYear !== null ? String(shownYear) : null);
  }

  function selectTeam(nextTeamId: number | null) {
    replaceSearchParam(TEAM_FILTER_PARAM, nextTeamId === null ? null : String(nextTeamId));
    // The new team may have no games in the shown year: the address then names the year that is shown instead.
    const nextYear = pickPastYear(yearsOfTeam(pastYears, nextTeamId), yearParam);
    if (yearParam !== null) replaceSearchParam(PAST_YEAR_PARAM, nextYear === null ? null : String(nextYear));
  }

  function openOlderYear(next: number) {
    replaceSearchParam(PAST_YEAR_PARAM, String(next));
    listRef.current?.scrollIntoView();
  }

  const tabClass = (selected: boolean) => `min-h-12 px-4 py-3 font-heading text-[18px] font-semibold uppercase leading-none transition-colors sm:px-7 sm:text-[22px] ${selected ? "bg-white text-[#050505]" : "border border-white/40 text-white hover:border-white"}`;

  return (
    <section ref={listRef} aria-label="Spēļu saraksts" className="scroll-mt-28 pt-6 sm:pt-8">
      <div className="mb-8 grid grid-cols-2 gap-2 sm:mb-10 sm:flex sm:flex-wrap sm:gap-3">
        <button type="button" aria-pressed={view === "upcoming"} onClick={() => selectView("upcoming")} className={tabClass(view === "upcoming")}>
          Nākamās
        </button>

        <button type="button" aria-pressed={view === "past"} onClick={() => selectView("past")} className={tabClass(view === "past")}>
          Aizvadītās
        </button>
        {/* On a phone each filter takes its own row under the tabs; from sm up they sit at the right. */}
        <div className="col-span-2 flex min-w-0 flex-col gap-2 sm:ml-auto sm:w-fit sm:max-w-full sm:flex-row sm:gap-3">
          {(teamOptions.length > 0 || teamName) && (
            <div className="min-w-0 sm:w-fit sm:max-w-full">
              <TeamFilterSelect teamOptions={teamOptions} teamId={teamId} selectedName={teamName} onChange={selectTeam} />
            </div>
          )}
          {shownYear !== null && (
            // After the team filter, and on a wide screen its place stays taken on the other tab: nothing jumps.
            <div className={view === "past" ? "" : "hidden sm:invisible sm:block"}>
              <YearFilterSelect years={years} year={shownYear} onChange={(next) => replaceSearchParam(PAST_YEAR_PARAM, String(next))} />
            </div>
          )}
        </div>
      </div>

      {(["upcoming", "past"] as const).map((panel) => {
        const loading = panel === "past" && isLoading;
        const panelEntries = filterScheduleByTeam(panel === "upcoming" ? upcoming : past, teamId);
        return (
          <div key={`${panel}:${teamId}`} hidden={view !== panel} aria-busy={loading} className={`site-panel-enter transition-opacity ${loading ? "opacity-40" : ""}`}>
            {panelEntries.length > 0 ? (
              <div className="grid gap-5 md:grid-cols-2 xl:grid-cols-3 xl:gap-7">
                {panelEntries.map((entry) => <ScheduleCard key={entry.key} entry={entry} />)}
              </div>
            ) : (
              <p className="py-14 text-base text-white/70">
                {loading ? "Ielādē…" : teamName ? `${teamName}: ${panel === "upcoming" ? "nākamās spēles šobrīd nav ieplānotas." : "aizvadītu spēļu vēl nav."}` : panel === "upcoming" ? "Nākamās spēles šobrīd nav ieplānotas." : "Aizvadītu spēļu vēl nav."}
              </p>
            )}
          </div>
        );
      })}

      {view === "past" && olderYear !== undefined && (
        <button type="button" onClick={() => openOlderYear(olderYear)} className={`mt-10 ${tabClass(false)}`}>
          {olderYear}. gada spēles →
        </button>
      )}
    </section>
  );
}
