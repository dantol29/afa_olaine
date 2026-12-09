import { notFound } from "next/navigation";

import { AdminLink } from "@/components/admin/admin-link";
import { AdminTabs } from "@/components/admin/admin-tabs";
import { RecordHistory } from "@/components/admin/record-history";
import { teams } from "@/db/schema";
import { loadSportOptions, loadTeamCard, loadTeamLabels, loadTeamOptions, loadTeamPositions } from "@/lib/admin-club-data";
import { loadCopySeasonChoices, loadRosterPlayerChoices, loadTeamRoster } from "@/lib/admin-player-data";
import { loadRecordHistory } from "@/lib/admin-record-history";
import { cn } from "@/lib/utils";

import { RosterEditor } from "./roster-editor";
import { TeamForm } from "./team-form";

const TABS = [
  { key: "pamati", label: "Pamati" },
  { key: "sastavs", label: "Sastāvs" },
  { key: "vadiba", label: "Vadība" },
  { key: "vesture", label: "Vēsture" },
] as const;

export default async function AdminTeamCardPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ tab?: string; sezona?: string }>;
}) {
  const [{ id }, { tab, sezona }] = await Promise.all([params, searchParams]);
  const sportOptions = await loadSportOptions();

  if (id === "new") return <TeamForm mode="create" sportOptions={sportOptions} />;

  const teamId = Number(id);
  if (!Number.isSafeInteger(teamId)) notFound();
  const team = await loadTeamCard(teamId);
  if (!team) notFound();
  const active = TABS.find((candidate) => candidate.key === tab)?.key ?? "pamati";

  return (
    <div>
      <h1 className="mb-1 text-2xl font-extrabold text-club-navy">{team.name}</h1>
      <p className="mb-4 text-sm text-slate-500">
        {team.sportName}
        {team.isMain && " · Pamatkomanda"}
        {!team.isActive && " · neaktīva"}
      </p>
      <AdminTabs
        active={active}
        tabs={TABS.map((candidate) => ({ ...candidate, href: `/admin/komandas/${team.id}?tab=${candidate.key}` }))}
      />
      {active === "pamati" && <TeamForm mode="edit" team={team} sportOptions={sportOptions} />}
      {active === "sastavs" && <TeamRoster teamId={team.id} sportId={team.sportId} requestedSeasonId={Number(sezona) || null} />}
      {active === "vadiba" && <TeamStaff teamId={team.id} />}
      {active === "vesture" && <RecordHistory rows={await loadRecordHistory(teams, team.id)} />}
    </div>
  );
}

/** The roster of one season: season links (current marked, a draft marked), then the editor. */
async function TeamRoster({ teamId, sportId, requestedSeasonId }: { teamId: number; sportId: number; requestedSeasonId: number | null }) {
  const [{ choices, season, rows }, players, teamOptions, labels, seasons] = await Promise.all([
    loadTeamRoster(teamId, sportId, requestedSeasonId),
    loadRosterPlayerChoices(),
    loadTeamOptions(),
    loadTeamLabels(),
    loadCopySeasonChoices(),
  ]);
  if (!season) {
    return (
      <p className="rounded-xl bg-white p-8 text-center text-sm text-slate-400 shadow-sm">
        Šim sporta veidam vēl nav nevienas sezonas. Sezonu pievieno sadaļā Sezonas.
      </p>
    );
  }
  return (
    <div>
      <nav aria-label="Sezonas" className="mb-5 flex flex-wrap gap-2">
        {choices.map((choice) => (
          <AdminLink
            key={choice.id}
            href={`/admin/komandas/${teamId}?tab=sastavs&sezona=${choice.id}`}
            aria-current={choice.id === season.id ? "page" : undefined}
            className={cn(
              "rounded-lg border px-3 py-1.5 text-sm font-semibold",
              choice.id === season.id ? "border-club-red bg-white text-club-navy" : "border-slate-200 bg-white text-slate-500 hover:text-club-navy",
            )}
          >
            {choice.name}
            {choice.isCurrent && <span className="ml-1.5 text-xs font-normal text-club-red">pašreizējā</span>}
            {choice.isDraft && <span className="ml-1.5 text-xs font-normal text-slate-400">melnraksts</span>}
          </AdminLink>
        ))}
      </nav>
      {season.isDraft && (
        <p className="mb-4 rounded-lg bg-club-gray-light px-3 py-2 text-sm text-club-navy">
          Šī sezona vēl nav pašreizējā: mājaslapa rāda pašreizējās sezonas sastāvu, līdz sezona tiek pārslēgta sadaļā Sezonas.
        </p>
      )}
      <RosterEditor
        key={season.id}
        teamId={teamId}
        seasonId={season.id}
        sportId={sportId}
        rows={rows}
        players={players}
        teams={teamOptions.map((team) => ({ id: team.id, label: labels.get(team.id) ?? team.name, sportId: team.sportId, isActive: team.isActive }))}
        seasons={seasons}
      />
    </div>
  );
}

/** People holding a position in this team; positions are added and removed on the person's card. */
async function TeamStaff({ teamId }: { teamId: number }) {
  const positions = await loadTeamPositions(teamId);
  return (
    <div>
      <table className="w-full overflow-hidden rounded-xl bg-white text-left text-sm shadow-sm">
        <thead>
          <tr className="border-b border-slate-200 text-slate-400">
            <th className="p-4 font-semibold">Cilvēks</th>
            <th className="p-4 font-semibold">Loma</th>
          </tr>
        </thead>
        <tbody>
          {positions.map((position) => (
            <tr key={position.id} className="border-b border-slate-100 last:border-0">
              <td className="p-4 font-semibold text-club-navy">
                <AdminLink href={`/admin/vadiba/${position.staffId}`} className={position.isVisible ? "hover:underline" : "text-slate-400 hover:underline"}>
                  {position.isVisible ? position.staffName : `${position.staffName} (slēpts)`}
                </AdminLink>
              </td>
              <td className="p-4 text-slate-500">{position.role.name}</td>
            </tr>
          ))}
          {positions.length === 0 && (
            <tr>
              <td colSpan={2} className="p-8 text-center text-slate-400">Šajā komandā vēl nav neviena amata.</td>
            </tr>
          )}
        </tbody>
      </table>
      <p className="mt-3 text-xs text-slate-400">Amatus pievieno un noņem cilvēka kartītē sadaļā Vadība.</p>
    </div>
  );
}
