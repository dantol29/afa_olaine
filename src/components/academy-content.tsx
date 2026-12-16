"use client";

import Image from "next/image";
import { AppLink as Link } from "@/components/app-link";
import { playerProfilePath, staffProfilePath } from "@/lib/club-paths";
import { TEAM_FILTER_PARAM, parseIdParam, replaceSearchParam } from "@/lib/url-state";
import { useUrlParam } from "@/lib/use-url-param";

type AcademyTeam = {
  id: number;
  name: string;
  groupPhotoUrl: string | null;
  players: { id: number; name: string; number: number | null; position: string | null }[];
  staff: { id: number; name: string; role: string; photoUrl: string | null }[];
};

// A team is reached by `?komanda=<id>` (search links there too), not by an anchor; an unknown or inactive team's
// number selects nothing and the page opens with all teams.

export function AcademyContent({ teams, initialTeam, heading = "Akadēmijas komandas" }: { teams: AcademyTeam[]; initialTeam: string | null; heading?: string }) {
  const selectedTeamId = parseIdParam(useUrlParam(TEAM_FILTER_PARAM, initialTeam), teams);
  const visibleTeams = selectedTeamId === null ? teams : teams.filter((team) => team.id === selectedTeamId);

  return (
    <section aria-label={heading} className="mx-auto w-[calc(100%-3rem)] max-w-[1500px] pb-20 pt-6 text-white md:w-[calc(100%-10rem)] sm:pt-8 xl:pb-28">
      {teams.length === 0 && <p className="text-white/60">{heading} tiks pievienotas.</p>}
      {teams.length > 0 && (
        <div className="mb-8 flex gap-2 overflow-x-auto sm:mb-10 sm:gap-3" role="group" aria-label="Filtrēt pēc komandas">
          {[null, ...teams.map((team) => team.id)].map((teamId) => {
            const selected = selectedTeamId === teamId;
            return (
              <button
                key={teamId ?? "all"}
                type="button"
                aria-pressed={selected}
                onClick={() => replaceSearchParam(TEAM_FILTER_PARAM, teamId === null ? null : String(teamId))}
                className={`min-h-control-xl shrink-0 px-4 py-3 font-heading text-display-18 font-semibold uppercase leading-none transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white sm:px-7 sm:text-display-20 ${selected ? "bg-white text-on-brand" : "border border-white/40 text-white hover:border-white"}`}
              >
                {teamId === null ? "Visas komandas" : teams.find((team) => team.id === teamId)?.name}
              </button>
            );
          })}
        </div>
      )}
      <div className="space-y-16 md:space-y-24">
        {visibleTeams.map((team) => (
          <article key={team.id} data-team-id={team.id}>
            <div className="mb-7 flex items-baseline justify-between gap-4">
              <div>
                <h2 className="font-heading text-4xl font-semibold uppercase leading-none md:text-6xl">{team.name}</h2>
              </div>
              <span className="text-sm text-white/50">{team.players.length} spēlētāji</span>
            </div>
            <div className="grid gap-8 lg:grid-cols-[minmax(0,1.15fr)_minmax(0,1fr)] lg:gap-12">
              <div>
                <div className="relative aspect-[16/10] overflow-hidden bg-surface">
                  {team.groupPhotoUrl ? (
                    <Image src={team.groupPhotoUrl} alt={`${team.name} komandas kopbilde`} fill sizes="(min-width: 1024px) 55vw, 100vw" className="object-cover" unoptimized />
                  ) : (
                    <div className="flex h-full items-center justify-center px-5 text-center text-sm text-white/45">Komandas foto tiks pievienots</div>
                  )}
                </div>
                {team.staff.length > 0 && (
                  <section aria-labelledby={`academy-staff-${team.id}`} className="mt-8">
                    <h3 id={`academy-staff-${team.id}`} className="mb-4 font-heading text-2xl font-semibold uppercase">Treneri</h3>
                    <ul className="grid gap-4 sm:grid-cols-2">
                      {team.staff.map((person) => (
                        <li key={person.id}>
                          <Link href={staffProfilePath(person.id)} className="group flex h-full items-center gap-4 focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-brand">
                            {person.photoUrl && <Image src={person.photoUrl} alt={person.name} width={72} height={88} sizes="72px" className="h-[88px] w-[72px] shrink-0 object-contain object-bottom" />}
                            <div className="min-w-0">
                              <p className="break-words font-heading text-xl font-semibold uppercase transition-colors group-hover:text-brand">{person.name}</p>
                              <p className="mt-1 text-sm text-white/55">{person.role}</p>
                            </div>
                          </Link>
                        </li>
                      ))}
                    </ul>
                  </section>
                )}
              </div>
              <div>
                <h3 className="mb-4 font-heading text-2xl font-semibold uppercase">Sastāvs</h3>
                {team.players.length === 0 ? (
                  <p className="border-t border-white/15 py-5 text-white/55">Sastāvs tiks papildināts</p>
                ) : (
                  <ul className="divide-y divide-white/15 border-t border-white/15">
                    {team.players.map((player) => (
                      <li key={player.id} className="grid grid-cols-[2.5rem_minmax(0,1fr)] items-baseline gap-x-3 gap-y-1 py-4 sm:grid-cols-[2.5rem_minmax(0,1fr)_auto]">
                        <span className="font-heading text-2xl text-brand">{player.number ?? "—"}</span>
                        <Link href={playerProfilePath(player.id)} className="font-heading text-xl font-semibold uppercase transition-colors hover:text-brand focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-brand">{player.name}</Link>
                        {player.position && <span className="col-start-2 text-sm text-white/55 sm:col-start-auto">{player.position}</span>}
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            </div>
          </article>
        ))}
      </div>
    </section>
  );
}
