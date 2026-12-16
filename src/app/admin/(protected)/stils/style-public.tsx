"use client";

import { AnnoBanner } from "@/components/anno-banner";
import { CLUB_NAVY_COLOUR, CLUB_RED_COLOUR } from "@/lib/colours";
import { ArticleShareButtons } from "@/components/article-share-buttons";
import { CalendarDatePicker } from "@/components/calendar-date-picker";
import { BallIcon } from "@/components/ball-icon";
import { CalendarMonthGrid } from "@/components/calendar-month-grid";
import { EventCard } from "@/components/event-card";
import { GameFlowRow, ProtocolPlayerRow } from "@/components/game-protocol-parts";
import { MatchCard } from "@/components/match-card";
import { MonthPicker } from "@/components/month-picker";
import { NewsCards } from "@/components/news-grid";
import { SearchResultGroups, SiteSearch } from "@/components/site-search";
import { SponsorShowcase } from "@/components/sponsor-showcase";
import { TeamCalendarSubscribe } from "@/components/team-calendar-subscribe";
import { TeamFilterSelect } from "@/components/team-filter-select";
import { TeamLogo } from "@/components/team-logo";
import { AddressWithPin, MapsLink } from "@/components/venue-address";

import { PLACEHOLDER_PHOTOS } from "./placeholder";
import { Section, Specimen } from "./section";

// Public components, drawn inside the admin.

const nothing = () => {};

const GAME = {
  id: -1, day: "12", month: "DEC", year: "2026", weekday: "Sestdiena", time: "12:00",
  home: { name: "AFA Olaine", initials: "AFA", color: CLUB_RED_COLOUR }, away: { name: "Parauga komanda", initials: "PAR", color: CLUB_NAVY_COLOUR },
  venue: "Parauga stadions", venueAddress: "Parauga iela 1, Olaine", league: "Parauga līga", homeScore: 2, awayScore: 1,
};
const FLOW_LINE = { id: -1, sequence: 1, kind: "goal", side: "home" as const, playerId: -1, who: "Parauga spēlētājs", secondPlayerId: -2, second: "Parauga komandas biedrs", minute: 12, addedMinutes: null, score: "1:0" };
const FLOW_LINES = [
  FLOW_LINE,
  { ...FLOW_LINE, id: -2, kind: "yellow", side: "away" as const, who: "Parauga pretinieks", second: null, minute: 45, addedMinutes: 2, score: null },
  { ...FLOW_LINE, id: -3, kind: "substitution", who: "Parauga maiņa", second: "Parauga spēlētājs", minute: 60, score: null },
];
const PROTOCOL_PLAYER = { playerId: -1, number: 7, name: "Parauga spēlētājs", isGoalkeeper: false, isCaptain: true, isStarter: true };
const PROTOCOL_MARKS = [
  { kind: "goal" as const, label: "12'" }, { kind: "own_goal" as const, label: "20'" }, { kind: "missed_penalty" as const, label: "30'" }, { kind: "yellow" as const, label: "45+2'" },
  { kind: "red" as const, label: "80'" }, { kind: "on" as const, label: "60'" }, { kind: "off" as const, label: "75'" },
];
const EVENT = {
  id: -1, title: "Parauga pasākums", day: "19", month: "DEC", year: "2026", rawDate: "2026-12-19", rawEndDate: null,
  startTime: "10:00", endTime: "12:00", location: "Parauga halle", address: "Parauga iela 1, Olaine", teams: [], href: null, isPast: false,
};
// "#" keeps the cards' links on this page.
const ARTICLE = {
  id: -1, slug: "paraugs", path: "#", title: "Parauga ziņas virsraksts", excerpt: "Īss parauga apraksts divās rindiņās.",
  date: "12.12.2026", dateKey: "2026-12-12", category: "Klubs" as const, teams: [], image: PLACEHOLDER_PHOTOS[1],
};

// Results link by id (`groupResults`); the specimen frame is `inert`, so they cannot lead off this page.
const SEARCH_RESULTS = {
  articles: [], teams: [],
  players: [
    { id: -1, name: "Parauga spēlētājs", photoUrl: PLACEHOLDER_PHOTOS[0], teams: "Pirmā komanda", isFormer: false },
    { id: -2, name: "Spēlētājs bez foto", photoUrl: null, teams: null, isFormer: true },
  ],
  staff: [{ id: -3, name: "Parauga trenere", role: "Trenere", photoUrl: PLACEHOLDER_PHOTOS[0] }],
};

export function StylePublic() {
  return (
    <Section id="public" title="Publiskās daļas elementi">
      <Specimen preview name="Spēles kartīte" source="components/match-card.tsx; venue-address.tsx"><div className="max-w-md"><MatchCard game={GAME} homeBorderStripe="" awayBorderStripe="" /></div></Specimen>
      <Specimen preview name="Spēles gaitas rinda (spēles lapa)" source="components/game-protocol-parts.tsx">
        <ol className="flex max-w-3xl flex-col gap-2">{FLOW_LINES.map((line) => <GameFlowRow key={line.id} line={line} teamLabel={line.side === "home" ? "AFA" : "PAR"} />)}</ol>
      </Specimen>
      <Specimen preview name="Spēlētāja rinda protokolā: ar saiti uz profilu; ar daudzām atzīmēm (spēles lapa)" source="components/game-protocol-parts.tsx">
        <ul className="max-w-xl bg-field p-5">
          <ProtocolPlayerRow player={PROTOCOL_PLAYER} marks={PROTOCOL_MARKS} href="#" />
          <ProtocolPlayerRow player={PROTOCOL_PLAYER} marks={[...PROTOCOL_MARKS, ...PROTOCOL_MARKS, ...PROTOCOL_MARKS]} />
        </ul>
      </Specimen>
      <Specimen preview name="Vārtu bumba: vārti un vārti savos vārtos" source="components/ball-icon.tsx">
        <div className="flex gap-3 bg-field p-5"><BallIcon /><BallIcon own /></div>
      </Specimen>
      <Specimen preview name="Pasākuma kartīte" source="components/event-card.tsx; venue-address.tsx"><div className="max-w-md"><EventCard event={EVENT} borderStripe="" /></div></Specimen>
      <Specimen preview name="Ziņu kartītes" source="components/news-grid.tsx"><NewsCards articles={[ARTICLE]} headingLevel="h3" /></Specimen>
      <Specimen preview name="Komandas filtrs, mēneša izvēle, datuma izvēle" source="team-filter-select.tsx; month-picker.tsx; calendar-date-picker.tsx">
        <div className="flex flex-col items-start gap-3">
          <TeamFilterSelect teamOptions={[{ id: 1, name: "Pirmā komanda", sport: "Futbols" }]} teamId={null} onChange={nothing} />
          <MonthPicker label="Mēnesis" isFiltered={false} selected="2026-12" months={["2026-12"]} currentYear={2026} onSelect={nothing} />
          <CalendarDatePicker value={new Date("2026-12-12T12:00:00Z")} onSelect={nothing} />
        </div>
      </Specimen>
      <Specimen preview name="Mēneša dienas" source="components/calendar-month-grid.tsx">
        <div className="max-w-xs"><CalendarMonthGrid year={2026} month={11} selectedKey="2026-12-12" todayKey="2026-12-10" onPick={nothing} /></div>
      </Specimen>
      <Specimen preview name="Komandas logo vietā" source="components/team-logo.tsx">
        <TeamLogo src={null} name="Parauga komanda" width={56} height={56} className="size-14" fallbackClassName="grid size-14 place-items-center border border-white/35 font-heading" fallbackText="PK" />
      </Specimen>
      <Specimen preview name="Adrese" source="components/venue-address.tsx">
        <div className="flex flex-col gap-2 text-sm">
          <AddressWithPin address="Parauga iela 1, Olaine" />
          <MapsLink address="Parauga iela 1, Olaine" className="inline-flex items-center gap-2 underline" iconClassName="size-4" />
        </div>
      </Specimen>
      <Specimen preview name="Meklēšana, dalīšanās, kalendāra abonēšana" source="site-search.tsx; article-share-buttons.tsx; team-calendar-subscribe.tsx">
        <div className="flex flex-col items-start gap-4">
          <SiteSearch />
          <ArticleShareButtons title="Parauga ziņa" address="/admin/stils" />
          <TeamCalendarSubscribe teamId={-1} teamName="Pirmā komanda" siteUrl="https://example.lv" />
        </div>
      </Specimen>
      <Specimen preview name="Meklēšanas rezultāti" source="components/site-search.tsx">
        <SearchResultGroups results={SEARCH_RESULTS} onNavigate={nothing} />
      </Specimen>
      <Specimen preview name="Anno 2013" source="components/anno-banner.tsx"><AnnoBanner /></Specimen>
      <Specimen preview name="Sponsori" source="components/sponsor-showcase.tsx">
        <SponsorShowcase contactEmail="paraugs@example.lv" partners={[{ id: -1, name: "Parauga sponsors", logoUrl: PLACEHOLDER_PHOTOS[0], logoWidth: 180, logoHeight: 120, size: "sm", needsWhite: false, websiteUrl: null }]} />
      </Specimen>
    </Section>
  );
}
