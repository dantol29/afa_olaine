import type { ReactNode } from "react";

import Image from "next/image";
import Link from "next/link";
import { ChevronRight, House, UserRound } from "lucide-react";

import { FOOTBALL_SPORT_KEY, FUTSAL_SPORT_KEY } from "@/lib/club-paths";
import { formatFullDate } from "@/lib/date-display";
import type { PlayerProfile, StaffProfile } from "@/lib/public-profile-data";
import { sanitizeRichText } from "@/lib/rich-text";
import { FORMER_PLAYER_NOTE } from "@/lib/rules/player-display";
import { formerStaffNote } from "@/lib/rules/staff-role";

type ProfileStat = { value: ReactNode; label: string; wide?: boolean };
type PersonProfile = { name: string; number: number | null; subtitle: string | null; note?: string; photoUrl: string | null; stats: ProfileStat[]; descriptionHtml?: string | null };

/** A stored "YYYY-MM-DD" birthdate as "DD.MM.YYYY."; anything else is shown as stored. */
function formatBirthdate(value: string): string {
  const shown = formatFullDate(value);
  return shown === value ? value : `${shown}.`;
}

/** A country code as its Latvian name; free text as written. Empty stays empty: the tile shows a dash, no guess. */
function nationalityLabel(value: string | null): string {
  const nationality = value?.trim() ?? "";
  if (!nationality) return "—";
  return /^[a-z]{2}$/i.test(nationality)
    ? new Intl.DisplayNames(["lv"], { type: "region", fallback: "code" }).of(nationality.toUpperCase()) ?? nationality
    : nationality;
}

/** "in football", "in futsal" in Latvian; the club has no other sport. */
const SPORT_PLACE: Record<string, string> = { [FOOTBALL_SPORT_KEY]: "futbolā", [FUTSAL_SPORT_KEY]: "futzālā" };

/** One number; with two sports, a number for each. */
function goalsValue(player: PlayerProfile): ReactNode {
  if (player.sportGoals.length < 2) return player.goals;
  return (
    <span className="flex flex-wrap items-baseline gap-x-[0.8em] gap-y-1">
      {player.sportGoals.map((sport) => (
        <span key={sport.sportKey}>
          {sport.goals}
          <small className="ml-1 text-[10px] font-normal text-white/65 sm:ml-2 sm:text-base">{SPORT_PLACE[sport.sportKey] ?? sport.sportKey}</small>
        </span>
      ))}
    </span>
  );
}

export function PlayerProfileContent({ player }: { player: PlayerProfile }) {
  return (
    <PersonProfileContent
      person={{
        name: player.name,
        number: player.number,
        subtitle: player.position ?? "Spēlētājs",
        note: player.isFormer ? FORMER_PLAYER_NOTE : undefined,
        photoUrl: player.photoUrl,
        stats: [
          // A former player plays no current season: the tile would always say zero.
          ...(player.isFormer ? [] : [{ value: goalsValue(player), label: "Gūtie vārti šosezon" }]),
          { value: formatBirthdate(player.birthdate), label: "Dzimšanas datums" },
          { value: nationalityLabel(player.nationality), label: "Pilsonība", wide: true },
        ],
      }}
    />
  );
}

/** Under the name the main role (no positions: no line); then the description, where the licence is written; then
 *  every position as "team — role". */
export function StaffProfileContent({ person }: { person: StaffProfile }) {
  return (
    <PersonProfileContent
      person={{
        name: person.name,
        number: null,
        subtitle: person.mainRole,
        note: person.isFormer ? formerStaffNote(person.positions.map((position) => position.role)) : undefined,
        photoUrl: person.photoUrl,
        descriptionHtml: person.description,
        stats: person.positions.map((position) => ({ value: position.team, label: position.role, wide: true })),
      }}
    />
  );
}

function PersonProfileContent({ person }: { person: PersonProfile }) {
  return (
    <>
      <section aria-labelledby="player-profile-title" data-site-hero className="relative isolate min-h-[660px] overflow-hidden bg-[#050505] text-white sm:min-h-[720px] lg:min-h-[820px]">
        {person.photoUrl && (
          <Image src={person.photoUrl} alt="" fill priority sizes="100vw" className="-z-20 scale-[1.7] object-contain object-center opacity-25 blur-md" />
        )}
        <div aria-hidden="true" className="pointer-events-none absolute inset-0 -z-10 bg-[linear-gradient(180deg,rgba(5,5,5,.92)_0%,rgba(5,5,5,.35)_28%,rgba(5,5,5,.2)_55%,#050505_100%)]" />
        <Image src="/afaolaine-logo-outline.png" alt="" width={700} height={700} className="pointer-events-none absolute left-1/2 top-1/2 -z-10 w-[520px] max-w-none -translate-x-1/2 -translate-y-1/2 opacity-[0.12] sm:w-[700px]" />

        <nav aria-label="Atpakaļceļš" className="relative z-20 mx-auto hidden w-[calc(100%-3rem)] max-w-[1500px] flex-wrap items-center gap-2 pt-28 font-heading text-sm font-semibold uppercase text-white/70 md:flex md:w-[calc(100%-10rem)] md:pt-32">
          <Link href="/" aria-label="Sākums" className="hover:text-white focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-white"><House className="size-5" aria-hidden="true" /></Link>
          <ChevronRight className="size-4" aria-hidden="true" />
          <Link href="/komanda" className="hover:text-white focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-white">Komanda</Link>
          <ChevronRight className="size-4" aria-hidden="true" />
          <span aria-current="page" className="text-white">{person.name}</span>
        </nav>

        <div className="pointer-events-none absolute inset-x-0 bottom-0 z-0 mx-auto h-[76%] max-w-[1500px] sm:h-[86%]">
          {person.photoUrl ? (
            <Image src={person.photoUrl} alt={person.name} fill priority sizes="(min-width: 1024px) 560px, (min-width: 640px) 470px, 90vw" className="object-contain object-bottom" />
          ) : (
            <div className="grid h-full place-items-center"><UserRound className="size-56 text-white/30" strokeWidth={0.5} aria-hidden="true" /></div>
          )}
        </div>
        <div aria-hidden="true" className="pointer-events-none absolute inset-x-0 bottom-0 z-[1] h-[30%] bg-gradient-to-t from-[#050505] via-[#050505]/65 to-transparent" />

        <div className="absolute inset-x-0 bottom-10 z-10 mx-auto flex w-[calc(100%-3rem)] max-w-[1500px] items-end justify-start gap-5 sm:justify-between sm:gap-4 md:w-[calc(100%-10rem)] lg:bottom-14">
          <div className="order-2 min-w-0 pb-1 sm:order-1 sm:max-w-[70%] sm:pb-0 lg:max-w-[45%]">
            <h1 id="player-profile-title" className="font-heading text-[27px] font-semibold uppercase leading-[0.95] tracking-tight drop-shadow-[0_3px_12px_rgba(0,0,0,.6)] sm:text-[68px] sm:leading-[0.9] lg:text-[84px]">{person.name}</h1>
            {person.subtitle && <p className="mt-1 text-[18px] text-white/85 sm:mt-4 sm:text-2xl">{person.subtitle}</p>}
            {person.note && <p className="mt-2 font-heading text-sm font-semibold uppercase tracking-wide text-[#fbb040] sm:text-base">{person.note}</p>}
          </div>
          {person.number !== null && <span aria-label={`Numurs ${person.number}`} className="order-1 shrink-0 font-heading text-[78px] font-semibold leading-[0.85] tracking-[-0.06em] text-white sm:order-2 sm:text-[160px] sm:leading-[0.75] sm:tracking-normal lg:text-[210px]">{person.number}</span>}
        </div>
      </section>

      {(person.stats.length > 0 || person.descriptionHtml) && (
        <section aria-labelledby="player-stats-title" className="mx-auto w-[calc(100%-3rem)] max-w-[1500px] pb-20 pt-10 text-white md:w-[calc(100%-10rem)] lg:pb-28 lg:pt-20">
          <h2 id="player-stats-title" className="font-heading text-[32px] font-semibold uppercase leading-none sm:text-[42px]">Info</h2>
          {person.descriptionHtml && (
            <div className="rich-page-content custom-page-body mt-7 max-w-[1100px] text-white/85" dangerouslySetInnerHTML={{ __html: sanitizeRichText(person.descriptionHtml) }} />
          )}
          {person.stats.length > 0 && (
            <div className="mt-7 grid grid-cols-2 gap-3 sm:gap-4 lg:max-w-[1100px] lg:grid-cols-3">
              {person.stats.map((stat, index) => (
                <div key={`${stat.label}-${index}`} className={`flex min-w-0 flex-col bg-[#151515] px-3 py-5 sm:px-6 sm:py-7 ${stat.wide ? "col-span-2 lg:col-span-1" : ""}`}>
                  <span className={`flex flex-1 flex-col justify-center font-heading text-[21px] font-semibold leading-none min-[390px]:text-[24px] sm:text-[44px] ${stat.wide ? "break-words leading-tight" : "whitespace-nowrap"}`}>{stat.value}</span>
                  <p className="mt-2 text-xs text-white/65 sm:text-sm">{stat.label}</p>
                </div>
              ))}
            </div>
          )}
        </section>
      )}
    </>
  );
}
