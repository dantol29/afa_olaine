import Image from "next/image";
import { TeamLogo } from "./team-logo";
import { AddressWithPin } from "./venue-address";

import { colorFor, initialsFor, MONTHS, type Team, type UpcomingGame } from "@/lib/games";
import { yearUnlessCurrent } from "@/lib/date-display";

/** `isTechnical`: a technical result, its score awarded; the card marks it "tehn." (plan §5.3). `isPostponed`: the game
 *  was put off; the card says so across its top, keeping the date it has until a new one is entered. */
export type MatchCardGame = UpcomingGame & {
  homeScore?: number | null; awayScore?: number | null; homePenalties?: number | null; awayPenalties?: number | null;
  isTechnical?: boolean; isPostponed?: boolean;
};

function dateLabel(game: UpcomingGame) {
  const month = MONTHS.indexOf(game.month) + 1;
  // The admin preview shows a card before its date is picked.
  const monthText = month > 0 ? String(month).padStart(2, "0") : "--";
  return `${game.day}.${monthText}.${yearUnlessCurrent(game.year)} ${game.time}`;
}

/** The score, home first, with the shootout of a drawn game under it: «2 : 2 (4:3 pen.)». */
function MatchScore({ game }: { game: MatchCardGame }) {
  const { homeScore, awayScore, homePenalties, awayPenalties } = game;
  if (homeScore == null || awayScore == null) return <span className="h-10 w-px bg-white/70" />;
  const hasShootout = homePenalties != null && awayPenalties != null;
  const label = `Rezultāts ${homeScore} pret ${awayScore}${hasShootout ? `, pēcspēles sitieni ${homePenalties} pret ${awayPenalties}` : ""}`;
  return (
    <span aria-label={label} className="flex flex-col items-center whitespace-nowrap font-heading font-semibold leading-none tabular-nums">
      <span className="text-[34px] sm:text-[40px]">{homeScore} : {awayScore}</span>
      {hasShootout && <span className="mt-1 text-base text-white/80">({homePenalties}:{awayPenalties} pen.)</span>}
    </span>
  );
}

function MatchCrest({ team }: { team: Team }) {
  // A club without a logo shows its initials on its own color, as the admin lists do.
  const initials = team.initials ?? initialsFor(team.name);
  const color = team.color ?? colorFor(team.name);
  return <TeamLogo src={team.logo} name={team.name} width={62} height={62} className="size-[62px] object-contain" fallbackText={initials} fallbackClassName={`grid size-[62px] place-items-center rounded-full font-heading text-lg text-white ${color}`} />;
}

export function MatchCard({
  game,
  homeBorderStripe,
  awayBorderStripe,
  compact = false,
}: {
  game: MatchCardGame;
  homeBorderStripe: string;
  awayBorderStripe: string;
  compact?: boolean;
}) {
  return (
    <article
      className={`relative isolate flex overflow-hidden bg-[#151515] p-5 pb-3 text-white sm:p-6 sm:pb-4 ${compact ? "min-h-[360px] sm:min-h-[390px]" : "min-h-[400px] xl:min-h-[460px] xl:p-8 xl:pb-4"}`}
    >
      <div aria-hidden="true" className="absolute inset-x-0 top-0 z-10 h-1.5" style={{ backgroundImage: homeBorderStripe }} />
      <div aria-hidden="true" className="absolute inset-x-0 bottom-0 z-10 h-1.5" style={{ backgroundImage: awayBorderStripe }} />
      <span aria-hidden="true" className="pointer-events-none absolute left-6 top-5 -z-10 font-heading text-[96px] font-semibold uppercase leading-none tracking-[-0.08em] text-white/[0.07] sm:text-[132px]">
        {game.home.name.replace(/[^\p{L}\p{N}]/gu, "").slice(0, 3)}
      </span>
      <span aria-hidden="true" className="pointer-events-none absolute bottom-24 right-6 -z-10 font-heading text-[96px] font-semibold uppercase leading-none tracking-[-0.08em] text-white/[0.07] sm:text-[132px]">
        {game.away.name.replace(/[^\p{L}\p{N}]/gu, "").slice(0, 3)}
      </span>

      <div className="flex w-full flex-col">
        {game.isPostponed && (
          <p className="-mx-5 mb-4 mt-[-0.875rem] bg-[#fbb040] px-5 py-2 text-center font-heading text-[24px] font-semibold uppercase leading-none tracking-wide text-[#050505] sm:-mx-6 sm:mt-[-1.125rem]">Pārcelta</p>
        )}
        <div className="flex items-center justify-between gap-4 text-sm font-semibold">
          <span>{game.day}. {game.month}</span>
          {game.leagueLogoUrl ? <Image src={game.leagueLogoUrl} alt={game.league} width={138} height={72} className="h-12 w-auto object-contain brightness-0 invert" /> : <span className="text-right font-heading text-sm font-semibold uppercase text-white/65">{game.league}</span>}
        </div>

        <div className={`mt-auto pb-4 sm:pb-5 ${compact ? "pt-12" : "pt-20"}`}>
          <div className="flex items-center gap-5">
            <MatchCrest team={game.home} />
            <MatchScore game={game} />
            <MatchCrest team={game.away} />
          </div>
          <h3 className={`mt-5 max-w-[520px] font-heading font-semibold uppercase leading-[1.12] ${compact ? "text-[24px] sm:text-[28px]" : "text-[24px] sm:text-[30px] xl:text-[36px]"}`}>
            {game.home.name}<br />{game.away.name}
          </h3>
          <p className="mt-4 font-sans text-[15px] font-semibold text-white sm:text-base">
            {dateLabel(game)}
            {game.isTechnical && <abbr title="Tehniskais rezultāts" className="ml-2 font-normal text-white/65 no-underline">tehn.</abbr>}
          </p>
          <p className="mt-1 max-w-md font-sans text-sm text-white/80">{game.venue}</p>
          {game.venueAddress && (
            <p className="max-w-md break-words font-sans text-sm text-white/55"><AddressWithPin address={game.venueAddress} /></p>
          )}
        </div>
      </div>
    </article>
  );
}
