import { ScheduleCard } from "./games-tabs";
import { pickHomeGames } from "@/lib/schedule";
import { getScheduleCards } from "@/lib/schedule-server";

const HOME_CARD_COUNT = 3;

export async function UpcomingGamesSection() {
  const { entries: schedule } = await getScheduleCards(new Date());
  // Games only: events are in /kalendars.
  const entries = pickHomeGames(schedule.filter((entry) => entry.kind === "game"), HOME_CARD_COUNT);
  if (entries.length === 0) return null;

  return (
    <section aria-label="Tuvākās spēles" className="bg-[#050505]">
      <div id="upcoming-games-heading" className="mx-auto grid w-[calc(100%-3rem)] max-w-[1500px] grid-cols-1 gap-5 pb-20 pt-40 md:w-[calc(100%-10rem)] md:grid-cols-2 xl:grid-cols-3 xl:gap-7 xl:pb-28 xl:pt-44">
        {entries.map((entry) => <ScheduleCard key={entry.key} entry={entry} />)}
      </div>
    </section>
  );
}
