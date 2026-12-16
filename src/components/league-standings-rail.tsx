"use client";

import Image from "next/image";
import { AppLink as Link } from "@/components/app-link";
import { ArrowLeft, ArrowRight } from "lucide-react";
import { useState } from "react";
import { SwiperSlide } from "swiper/react";
import type { Swiper as SwiperType } from "swiper";

import { initialStandingCardIndex } from "@/lib/league-standings-cards";
import { FullWidthGallery } from "./full-width-gallery";
import { TeamLogo } from "./team-logo";

type StandingCard = { pos: number; team: string; logo: string | null; played: number; points: number; isOurs: boolean };

export function LeagueStandingsRail({ url, standings }: { url: string; standings: StandingCard[] }) {
  const [swiper, setSwiper] = useState<SwiperType | null>(null);
  const initialCardIndex = initialStandingCardIndex(standings);
  const [canScrollPrev, setCanScrollPrev] = useState(false);
  const [canScrollNext, setCanScrollNext] = useState(false);
  const updateNavigation = (instance: SwiperType) => {
    setCanScrollPrev(!instance.isBeginning);
    setCanScrollNext(!instance.isEnd);
  };

  return (
    <>
      <div className="mx-auto w-[calc(100%-3rem)] max-w-[1500px] md:w-[calc(100%-10rem)]">
        <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-4">
          <div className="flex items-center gap-3 sm:gap-5">
            <h2 id="league-table-heading" className="font-heading text-display-30 font-semibold uppercase leading-none sm:text-display-42">Tabula</h2>
            <div className="flex items-center gap-2">
              <button type="button" disabled={!canScrollPrev} onClick={() => swiper?.slidePrev()} aria-label="Iepriekšējās komandas" className="grid size-control-lg place-items-center border border-white/50 transition-colors hover:border-white hover:bg-white hover:text-on-brand disabled:cursor-not-allowed disabled:border-white/25 disabled:text-white/40 disabled:hover:border-white/25 disabled:hover:bg-transparent disabled:hover:text-white/40"><ArrowLeft className="size-4" aria-hidden="true" /></button>
              <button type="button" disabled={!canScrollNext} onClick={() => swiper?.slideNext()} aria-label="Nākamās komandas" className="grid size-control-lg place-items-center border border-white/50 transition-colors hover:border-white hover:bg-white hover:text-on-brand disabled:cursor-not-allowed disabled:border-white/25 disabled:text-white/40 disabled:hover:border-white/25 disabled:hover:bg-transparent disabled:hover:text-white/40"><ArrowRight className="size-4" aria-hidden="true" /></button>
            </div>
          </div>
          <Link href={url} target="_blank" rel="noreferrer" className="ml-auto shrink-0 border border-white/50 px-3 py-2.5 font-heading text-xs font-semibold uppercase tracking-wide transition-colors hover:border-white hover:bg-white hover:text-on-brand sm:px-4 sm:text-sm">Visa tabula</Link>
        </div>
      </div>

      <FullWidthGallery
        className="mt-10 !overflow-visible"
        slideWidth={(width) => width >= 640 ? 280 : 230}
        spaceBetween={32}
        endOffset={0}
        freeMode
        onSwiper={(instance) => {
          setSwiper(instance);
          instance.slideTo(initialCardIndex, 0);
          updateNavigation(instance);
        }}
        onSlideChange={updateNavigation}
      >
        {standings.map((team) => (
          <SwiperSlide key={`${team.pos}-${team.team}`} className="!h-[260px] !w-[230px] sm:!h-[300px] sm:!w-[280px]">
            <article className={`relative flex h-full min-w-0 flex-col overflow-hidden p-5 sm:p-6 ${team.isOurs ? "standings-ours" : "bg-surface"}`}>
              {team.isOurs && team.logo && <Image src="/afaolaine-logo-outline.png" alt="" fill aria-hidden="true" className="pointer-events-none object-contain p-5 opacity-[0.3]" />}
              <span className="relative z-10 font-heading text-display-60 font-semibold leading-none text-white sm:text-display-76">{team.pos}</span>
              <TeamLogo src={team.logo} name={team.team} width={64} height={64} className="absolute right-5 top-6 z-10 size-[52px] object-contain sm:right-6 sm:top-7 sm:size-[64px]" fallbackClassName="absolute right-5 top-6 z-10 grid size-[52px] place-items-center rounded-full border border-white/30 font-heading text-xl sm:right-6 sm:top-7 sm:size-[64px]" />
              <h3 className="relative z-10 mt-auto max-w-[190px] font-heading text-display-24 font-semibold uppercase leading-[1.12] sm:text-display-30">{team.team}</h3>
              <dl className="relative z-10 mt-3 grid grid-cols-[1fr_auto] gap-x-4 gap-y-2 text-display-18 leading-none sm:text-display-20"><dt className="text-white/85">Punkti</dt><dd className="font-semibold">{team.points}</dd><dt className="text-white/65">Spēles</dt><dd className="text-white/80">{team.played}</dd></dl>
            </article>
          </SwiperSlide>
        ))}
      </FullWidthGallery>
    </>
  );
}
