"use client";

import { EventCard } from "./event-card";
import { MatchCard, type MatchCardGame } from "./match-card";
import { TeamFilterSelect } from "./team-filter-select";
import { MonthPicker, monthLabel } from "./month-picker";
import { MONTH_PARAM, filterScheduleByTeam, gamesMonth, monthsOfTeam, parseScheduleTeamParam, yearToLoad, splitSchedule, type MonthTeams, type ScheduleEntry, type ScheduleFilterTeam, type ScheduleGameFields } from "@/lib/schedule";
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

/** Games of /speles: the upcoming ones, or those of a month. The selected team (`?komanda=<team id>`) and month
 *  (`?menesis=YYYY-MM`) live in the URL; the initial values are the server-parsed ones so a link or refresh renders the
 *  same selection without a flash. `entries` hold every upcoming game and the past ones of `year` only: a month of
 *  another year is loaded from the server. */
export function GamesList({ entries, teams, teamOptions, months, year, todayKey, initialTeam, initialMonth }: {
  entries: ScheduleCardEntry[];
  teams: ScheduleFilterTeam[];
  teamOptions: ScheduleFilterTeam[];
  months: MonthTeams[];
  year: number | null;
  todayKey: string;
  initialTeam: string | null;
  initialMonth: string | null;
}) {
  const teamId = parseScheduleTeamParam(useUrlParam(TEAM_FILTER_PARAM, initialTeam), teams);
  const teamName = teams.find((team) => team.id === teamId)?.name;
  const teamEntries = filterScheduleByTeam(entries, teamId);
  const upcoming = splitSchedule(teamEntries).upcoming;
  const teamMonths = monthsOfTeam(months, teamId);
  const month = gamesMonth(useUrlParam(MONTH_PARAM, initialMonth), upcoming.length > 0, teamMonths);
  const isLoading = useServerRefresh(yearToLoad(month, year, todayKey));
  const shown = month ? teamEntries.filter((entry) => entry.kind === "game" && entry.game.rawDate.startsWith(month)) : upcoming;
  const emptyText = month ? "Šajā mēnesī spēļu nav." : "Nākamās spēles šobrīd nav ieplānotas.";

  return (
    <section aria-label="Spēļu saraksts" className="pt-6 sm:pt-8">
      <div className="mb-8 flex flex-col gap-2 sm:mb-10 sm:flex-row sm:gap-3">
        {(teamOptions.length > 0 || teamName) && (
          <div className="min-w-0 sm:w-fit sm:max-w-full">
            <TeamFilterSelect teamOptions={teamOptions} teamId={teamId} selectedName={teamName} onChange={(next) => replaceSearchParam(TEAM_FILTER_PARAM, next === null ? null : String(next))} />
          </div>
        )}
        <div>
          <MonthPicker
            label={month ? monthLabel(month) : "Nākamās spēles"}
            isFiltered={month !== gamesMonth(null, upcoming.length > 0, teamMonths)}
            selected={month}
            months={teamMonths}
            currentYear={Number(todayKey.slice(0, 4))}
            onSelect={(next) => replaceSearchParam(MONTH_PARAM, next)}
            extra={upcoming.length > 0 ? { label: "Nākamās spēles", onSelect: () => replaceSearchParam(MONTH_PARAM, null) } : undefined}
          />
        </div>
      </div>

      <div key={`${month}:${teamId}`} aria-busy={isLoading} className={`site-panel-enter transition-opacity ${isLoading ? "opacity-40" : ""}`}>
        {shown.length > 0 ? (
          <div className="grid gap-5 md:grid-cols-2 xl:grid-cols-3 xl:gap-7">
            {shown.map((entry) => <ScheduleCard key={entry.key} entry={entry} />)}
          </div>
        ) : (
          <p className="py-14 text-base text-white/70">{isLoading ? "Ielādē…" : teamName ? `${teamName}: ${emptyText}` : emptyText}</p>
        )}
      </div>
    </section>
  );
}
