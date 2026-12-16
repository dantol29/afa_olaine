import { AppLink as Link } from "@/components/app-link";
import { CalendarDays, ChevronRight, House, MapPin } from "lucide-react";

import { GameFlowRow, PersonName, ProtocolPlayerRow } from "@/components/game-protocol-parts";
import { TeamLogo } from "@/components/team-logo";
import { formatFullDate } from "@/lib/date-display";
import {
  gameFlow, lineupMarks, orderStaff, splitLineup, staffHeading,
} from "@/lib/game-page";
import type { GamePageData } from "@/lib/game-page-server";
import { FRIENDLY_LEAGUE, shortClubName } from "@/lib/games";

// One game: the hero with the score, «Spēles gaita» (the lines of the game, with the score after each goal) and
// «Spēles protokols» (both teams' lineups and staff), as the federation's page orders them. Whatever the protocol
// lacks is left out; a game with nothing but a score shows the score alone.

const STATUS_NOTES: Partial<Record<GamePageData["status"], string>> = { cancelled: "Atcelta", postponed: "Pārcelta" };
const SECTION_TITLE = "font-heading text-display-30 font-semibold uppercase leading-none sm:text-display-42";
const SUBTITLE = "font-heading text-display-18 font-semibold uppercase leading-none text-fg-muted";

function Crest({ name, logo }: { name: string; logo: string | null }) {
  return (
    <TeamLogo
      src={logo}
      name={name}
      width={96}
      height={96}
      className="size-24"
      fallbackText={shortClubName(name)}
      fallbackClassName="grid size-24 shrink-0 place-items-center rounded-full bg-brand font-heading text-display-24 font-semibold text-on-brand"
    />
  );
}

function Score({ game }: { game: GamePageData }) {
  const hasScore = game.homeScore !== null && game.awayScore !== null;
  const hasShootout = game.homePenalties !== null && game.awayPenalties !== null;
  return (
    <span className="flex flex-col items-center whitespace-nowrap font-heading font-semibold leading-none tabular-nums">
      <span className="text-display-96 sm:text-display-132">{hasScore ? `${game.homeScore} : ${game.awayScore}` : "– : –"}</span>
      {hasShootout && <span className="mt-2 text-display-16 text-fg-muted">({game.homePenalties}:{game.awayPenalties} pen.)</span>}
      {game.status === "technical" && <abbr title="Tehniskais rezultāts" className="mt-2 text-display-16 font-normal text-fg-muted no-underline">tehn.</abbr>}
    </span>
  );
}

function TeamColumn({ game, side }: { game: GamePageData; side: "home" | "away" }) {
  const flow = gameFlow(game.lines);
  const { starters, reserves } = splitLineup(game.lineups[side]);
  const coaches = orderStaff(game.staff[side]);
  const marks = lineupMarks(game.lineups[side], side, flow);
  const profile = (playerId: number | null) => (playerId === null ? undefined : game.playerHrefs[playerId]);
  return (
    <div className="bg-field p-5 sm:p-6">
      <h3 className="font-heading text-display-24 font-semibold uppercase leading-none">{game[side].name}</h3>
      {starters.length > 0 && (
        <ul className="mt-5 flex flex-col">
          {starters.map((player, index) => <ProtocolPlayerRow key={player.playerId ?? `opponent-${index}`} player={player} marks={marks(player)} href={profile(player.playerId)} />)}
        </ul>
      )}
      {reserves.length > 0 && (
        <div className="mt-6">
          <h4 className={SUBTITLE}>Rezervisti</h4>
          <ul className="mt-3 flex flex-col">
            {reserves.map((player, index) => <ProtocolPlayerRow key={player.playerId ?? `opponent-${index}`} player={player} marks={marks(player)} href={profile(player.playerId)} />)}
          </ul>
        </div>
      )}
      {coaches.length > 0 && (
        <div className="mt-6">
          <h4 className={SUBTITLE}>{staffHeading(coaches)}</h4>
          <ul className="mt-4 flex flex-col gap-3">
            {coaches.map((coach, index) => (
              <li key={index}>
                <span className="block font-semibold"><PersonName name={coach.name} href={coach.href} /></span>
                {staffHeading(coaches) === "Treneri" && coach.role && <span className="block text-display-14 text-fg-muted">{coach.role}</span>}
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}

export function GamePageContent({ game }: { game: GamePageData }) {
  const flow = gameFlow(game.lines);
  // The opponent's block comes from the copy of the source's page; without one, ours takes the full width.
  const protocolSides = (["home", "away"] as const).filter((side) => game.lineups[side].length + game.staff[side].length > 0);
  const league = game.championship && !game.championship.isFriendly ? game.championship.name : FRIENDLY_LEAGUE;
  const title = game.championship ? [league, game.round].filter(Boolean).join(" · ") : `${game.home.name} — ${game.away.name}`;
  const note = STATUS_NOTES[game.status];
  // Two of our entries in one game shorten to the same three symbols; their lines then carry the full names.
  const sameShort = shortClubName(game.home.name) === shortClubName(game.away.name);
  const teamLabels = sameShort
    ? { home: game.home.name, away: game.away.name }
    : { home: shortClubName(game.home.name), away: shortClubName(game.away.name) };
  const date = formatFullDate(game.date);

  return (
    <>
      <section aria-labelledby="game-title" data-site-hero className="inner-hero-glow relative isolate overflow-hidden pt-28 md:pt-32">
        <div className="mx-auto w-[calc(100%-3rem)] max-w-5xl pb-14 md:w-[calc(100%-10rem)] md:pb-24">
          <p className="flex flex-wrap items-center gap-3 font-heading text-display-14 font-semibold uppercase text-fg-muted">
            <Link href="/" aria-label="Sākums"><House className="size-5" aria-hidden="true" /></Link>
            <ChevronRight className="size-4" aria-hidden="true" />
            <Link href="/speles">Spēles</Link>
            <ChevronRight className="size-4" aria-hidden="true" />
            <span aria-current="page">{date}</span>
          </p>
          {note && <p className="mt-6 bg-brand px-5 py-2 text-center font-heading text-display-24 font-semibold uppercase text-on-brand">{note}</p>}
          <h1 id="game-title" className="mt-6 font-heading text-display-20 font-semibold uppercase tracking-wide text-brand">{title}</h1>
          <div className="mt-8 flex flex-col items-center justify-between gap-8 lg:flex-row">
            <div className="flex flex-1 flex-col items-center gap-4 text-center">
              <Crest name={game.home.name} logo={game.home.logo} />
              <span className="font-heading text-display-30 font-semibold uppercase leading-none">{game.home.name}</span>
            </div>
            <Score game={game} />
            <div className="flex flex-1 flex-col items-center gap-4 text-center">
              <Crest name={game.away.name} logo={game.away.logo} />
              <span className="font-heading text-display-30 font-semibold uppercase leading-none">{game.away.name}</span>
            </div>
          </div>
          <p className="mt-10 flex flex-wrap items-center justify-center gap-x-8 gap-y-2 text-fg-muted">
            <span className="flex items-center gap-2"><CalendarDays className="size-5" aria-hidden="true" />{date} {game.startTime}</span>
            {game.venue.name && (
              <span className="flex items-center gap-2"><MapPin className="size-5" aria-hidden="true" />{game.venue.name}{game.venue.address && `, ${game.venue.address}`}</span>
            )}
            {game.attendance !== null && <span>Skatītāju skaits: {game.attendance}</span>}
          </p>
          {game.referees.length > 0 && (
            <ul className="mt-4 flex flex-wrap items-center justify-center gap-x-8 gap-y-1 text-display-14 text-fg-muted">
              {game.referees.map((referee, index) => (
                <li key={index}>{referee.role ? `${referee.role}: ` : ""}<span className="font-semibold text-fg">{referee.name}</span></li>
              ))}
            </ul>
          )}
        </div>
      </section>
      <div className="mx-auto flex w-[calc(100%-3rem)] max-w-5xl flex-col gap-14 pb-20 pt-10 md:w-[calc(100%-10rem)] lg:pb-28">
        {flow.length > 0 && (
          <section aria-labelledby="game-flow-title">
            <h2 id="game-flow-title" className={SECTION_TITLE}>Spēles gaita</h2>
            <ol className="mt-7 flex flex-col gap-2">
              {flow.map((line) => (
                <GameFlowRow
                  key={line.id}
                  line={line}
                  teamLabel={teamLabels[line.side]}
                  whoHref={line.playerId === null ? undefined : game.playerHrefs[line.playerId]}
                  secondHref={line.secondPlayerId === null ? undefined : game.playerHrefs[line.secondPlayerId]}
                />
              ))}
            </ol>
          </section>
        )}
        {protocolSides.length > 0 && (
          <section aria-labelledby="game-protocol-title">
            <h2 id="game-protocol-title" className={SECTION_TITLE}>Spēles protokols</h2>
            <div className={`mt-7 grid gap-3 ${protocolSides.length > 1 ? "md:grid-cols-2" : ""}`}>
              {protocolSides.map((side) => <TeamColumn key={side} game={game} side={side} />)}
            </div>
          </section>
        )}
        {flow.length === 0 && protocolSides.length === 0 && <p className="bg-field p-8 text-center text-fg-muted">Spēles gaita un protokols vēl nav pievienots.</p>}
        {game.source && <p className="text-display-14 text-fg-muted">Avots: <a href={game.source.url} target="_blank" rel="noreferrer" className="underline">{game.source.label}</a></p>}
      </div>
    </>
  );
}
