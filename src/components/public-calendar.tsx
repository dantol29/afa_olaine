"use client";

import { ArrowLeft, ArrowRight } from "lucide-react";

import { ScheduleCard, type ScheduleCardEntry } from "./games-tabs";
import { CALENDAR_DATE_PARAM, MONTH_PARAM, calendarMonthKey, filterScheduleByTeam, parseDateKeyParam, parseScheduleTeamParam, type ScheduleFilterTeam, type MonthTeams, monthsOfTeam } from "@/lib/schedule";
import { TEAM_FILTER_PARAM, replaceSearchParam } from "@/lib/url-state";
import { TeamCalendarSubscribe } from "@/components/team-calendar-subscribe";
import { TeamFilterSelect } from "@/components/team-filter-select";
import { MonthPicker, monthLabel } from "@/components/month-picker";
import { yearUnlessCurrent } from "@/lib/date-display";
import { useServerRefresh } from "@/lib/use-server-refresh";
import { useUrlParam } from "@/lib/use-url-param";

const monthFormatter = new Intl.DateTimeFormat("lv-LV", { month: "long", timeZone: "UTC" });
const weekdays = ["Pr", "Ot", "Tr", "Ce", "Pk", "Se", "Sv"];

function dateFromKey(key: string) {
  return new Date(`${key}T12:00:00Z`);
}

function dateKey(date: Date) {
  return date.toISOString().slice(0, 10);
}

function displayMonth(date: Date) {
  const month = monthFormatter.format(date);
  return `${month[0].toUpperCase()}${month.slice(1)} ${yearUnlessCurrent(date.getUTCFullYear())}`.trim();
}

function displayDate(date: Date) {
  return `${date.getUTCDate()}. ${monthFormatter.format(date)} ${date.getUTCFullYear()}`;
}

function monthStart(date: Date) {
  return new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), 1, 12));
}

function changeMonth(date: Date, amount: number) {
  return new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + amount, 1, 12));
}

function calendarDays(month: Date) {
  const first = monthStart(month);
  const offset = (first.getUTCDay() + 6) % 7;
  const daysInMonth = new Date(Date.UTC(first.getUTCFullYear(), first.getUTCMonth() + 1, 0)).getUTCDate();
  const total = Math.ceil((offset + daysInMonth) / 7) * 7;
  return Array.from({ length: total }, (_, index) =>
    new Date(Date.UTC(first.getUTCFullYear(), first.getUTCMonth(), index - offset + 1, 12)),
  );
}

/** The shown month goes into the address: a refresh or the Back button returns to it. */
function replaceMonth(month: Date) {
  replaceSearchParam(MONTH_PARAM, dateKey(month).slice(0, 7));
}

function toggleSelectedDate(currentDate: string | null, clickedDate: string) {
  return currentDate === clickedDate ? null : clickedDate;
}

function overlaps(entry: ScheduleCardEntry, from: string, to: string) {
  if (entry.kind === "game") return entry.game.rawDate >= from && entry.game.rawDate <= to;
  return entry.event.rawDate <= to && (entry.event.rawEndDate ?? entry.event.rawDate) >= from;
}

/** `teams` are all of the club's teams: an inactive one is not offered in the list, but its link still filters.
 *  `entries` are those of `year` only: a month of another year is loaded from the server. */
export function PublicCalendar({ entries, teams, teamOptions, year, months, todayKey, initialTeam, initialDate, initialMonth, eventBorderStripe, siteUrl }: {
  entries: ScheduleCardEntry[];
  teams: ScheduleFilterTeam[];
  teamOptions: ScheduleFilterTeam[];
  year: number;
  months: MonthTeams[];
  todayKey: string;
  initialTeam: string | null;
  initialDate: string | null;
  initialMonth: string | null;
  eventBorderStripe: string;
  siteUrl: string;
}) {
  const teamId = parseScheduleTeamParam(useUrlParam(TEAM_FILTER_PARAM, initialTeam), teams);
  const teamName = teams.find((team) => team.id === teamId)?.name;
  // The calendar subscription is offered only for a team of the list: an inactive team opened from its link has none.
  const offeredTeam = teamOptions.find((team) => team.id === teamId);
  const selectedDate = parseDateKeyParam(useUrlParam(CALENDAR_DATE_PARAM, initialDate));
  const filtered = filterScheduleByTeam(entries, teamId);
  const visibleMonth = dateFromKey(`${calendarMonthKey(selectedDate, useUrlParam(MONTH_PARAM, initialMonth), todayKey)}-01`);
  const visibleYear = visibleMonth.getUTCFullYear();
  const isLoading = useServerRefresh(visibleYear === year ? null : visibleYear);
  const lastDay = new Date(Date.UTC(visibleMonth.getUTCFullYear(), visibleMonth.getUTCMonth() + 1, 0));
  const visibleItems = filtered.filter(entry => overlaps(entry, selectedDate ?? dateKey(visibleMonth), selectedDate ?? dateKey(lastDay)));

  function selectTeam(nextTeamId: number | null) {
    replaceSearchParam(MONTH_PARAM, null);
    replaceSearchParam(CALENDAR_DATE_PARAM, null);
    replaceSearchParam(TEAM_FILTER_PARAM, nextTeamId === null ? null : String(nextTeamId));
  }

  function navigateMonth(amount: number) {
    replaceMonth(changeMonth(visibleMonth, amount));
    replaceSearchParam(CALENDAR_DATE_PARAM, null);
  }

  /** null: back to today's month. */
  function selectMonth(month: string | null) {
    replaceSearchParam(MONTH_PARAM, month);
    replaceSearchParam(CALENDAR_DATE_PARAM, null);
  }

  function selectDay(day: Date) {
    replaceMonth(monthStart(day));
    replaceSearchParam(CALENDAR_DATE_PARAM, toggleSelectedDate(selectedDate, dateKey(day)));
  }

  return (
    <section aria-label="Spēļu un pasākumu kalendārs" className="mx-auto w-[calc(100%-3rem)] max-w-[1500px] pb-20 pt-6 text-white md:w-[calc(100%-10rem)] sm:pt-8 xl:pb-28">
      <div className="mb-8 flex flex-col gap-2 sm:mb-10 sm:flex-row sm:gap-3">
        {(teamOptions.length > 0 || teamName) && (
          <div className="min-w-0 sm:w-fit sm:max-w-full">
            <TeamFilterSelect teamOptions={teamOptions} teamId={teamId} selectedName={teamName} onChange={selectTeam} />
          </div>
        )}
        <div>
          <MonthPicker
            label={monthLabel(dateKey(visibleMonth).slice(0, 7))}
            isFiltered={dateKey(visibleMonth).slice(0, 7) !== todayKey.slice(0, 7)}
            selected={dateKey(visibleMonth).slice(0, 7)}
            months={monthsOfTeam(months, teamId)}
            currentYear={Number(todayKey.slice(0, 4))}
            onSelect={selectMonth}
            extra={{ label: "Šis mēnesis", onSelect: () => selectMonth(null) }}
          />
        </div>
      </div>

      <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_360px] xl:grid-cols-[minmax(0,1fr)_400px]">
        <div aria-busy={isLoading} className={`min-w-0 transition-opacity ${isLoading ? "opacity-40" : ""}`}>
          {visibleItems.length > 0 ? (
            <ul className="grid gap-5 xl:grid-cols-2" aria-label="Spēles un pasākumi">
              {visibleItems.map(entry => (
                <li key={entry.key}><ScheduleCard entry={entry} eventBorderStripe={eventBorderStripe} /></li>
              ))}
            </ul>
          ) : (
            <div className="border border-white/20 px-6 py-10 sm:px-8 sm:py-12">
              <p className="font-heading text-display-24 font-semibold uppercase sm:text-display-30">{isLoading ? "Ielādē…" : selectedDate ? "Šajā dienā nav spēļu vai pasākumu" : "Šajā mēnesī nav spēļu vai pasākumu"}</p>
              <p className="mt-2 font-sans text-sm text-white/60 sm:text-base">Izvēlies kalendārā citu dienu vai komandu.</p>
            </div>
          )}
        </div>

        <div className="self-start">
        <div className="bg-surface p-5 sm:p-7 lg:p-5 xl:p-7" aria-label="Kalendārs">
          <div className="mb-6 flex items-center justify-between gap-3">
            <h2 className="font-heading text-display-30 font-semibold uppercase leading-none sm:text-display-36 lg:text-display-30 xl:text-display-36">{displayMonth(visibleMonth)}</h2>
            <div className="flex gap-2">
              <button type="button" aria-label="Iepriekšējais mēnesis" onClick={() => navigateMonth(-1)} className="grid size-control-lg place-items-center border border-white/35 transition-colors hover:border-white hover:bg-white hover:text-on-brand focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand"><ArrowLeft className="size-4" aria-hidden="true" /></button>
              <button type="button" aria-label="Nākamais mēnesis" onClick={() => navigateMonth(1)} className="grid size-control-lg place-items-center border border-white/35 transition-colors hover:border-white hover:bg-white hover:text-on-brand focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand"><ArrowRight className="size-4" aria-hidden="true" /></button>
            </div>
          </div>
          <div className="grid grid-cols-7 text-center" aria-label={displayMonth(visibleMonth)}>
            {weekdays.map((day) => <div key={day} className="pb-3 font-sans text-display-12 font-semibold uppercase tracking-wide text-white/45 sm:text-xs">{day}</div>)}
            {calendarDays(visibleMonth).map((day) => {
              const key = dateKey(day);
              const hasEntries = filtered.some(entry => overlaps(entry, key, key));
              const isCurrentMonth = day.getUTCMonth() === visibleMonth.getUTCMonth();
              const isSelected = key === selectedDate;
              const isToday = key === todayKey;
              return (
                <button
                  key={key}
                  type="button"
                  aria-label={`${displayDate(day)}${hasEntries ? ", spēles vai pasākumi" : ""}`}
                  aria-pressed={isSelected}
                  aria-current={isToday ? "date" : undefined}
                  onClick={() => selectDay(day)}
                  className={`relative mx-auto flex size-control-lg flex-col items-center justify-center border-2 font-sans text-sm font-semibold transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand sm:size-control-xl sm:text-base lg:size-control-lg xl:size-control-xl ${isSelected ? "border-brand" : "border-transparent"} ${isCurrentMonth ? `${isToday ? "text-brand" : "text-white"} hover:bg-white/15` : "text-white/25 hover:bg-white/10"}`}
                >
                  {day.getUTCDate()}
                  {hasEntries && <span className="absolute bottom-1 size-1 rounded-full bg-brand" aria-hidden="true" />}
                </button>
              );
            })}
          </div>
          <div className="mt-5 flex items-center gap-2 border-t border-white/15 pt-4 font-sans text-xs text-white/60"><span className="size-1.5 rounded-full bg-brand" /> Dienas ar spēlēm vai pasākumiem</div>
        </div>
        {offeredTeam && <TeamCalendarSubscribe teamId={offeredTeam.id} teamName={offeredTeam.name} siteUrl={siteUrl} />}
        </div>
      </div>
    </section>
  );
}
