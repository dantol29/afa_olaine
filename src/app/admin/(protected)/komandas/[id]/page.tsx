import { notFound } from "next/navigation";

import { AdminLink } from "@/components/admin/admin-link";
import { AdminTabs } from "@/components/admin/admin-tabs";
import { RecordHistory } from "@/components/admin/record-history";
import { teams } from "@/db/schema";
import { loadSportOptions, loadTeamCard, loadTeamPositions } from "@/lib/admin-club-data";
import { loadRecordHistory } from "@/lib/admin-record-history";

import { TeamForm } from "./team-form";

const TABS = [
  { key: "pamati", label: "Pamati" },
  { key: "vadiba", label: "Vadība" },
  { key: "vesture", label: "Vēsture" },
] as const;

export default async function AdminTeamCardPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ tab?: string }>;
}) {
  const [{ id }, { tab }] = await Promise.all([params, searchParams]);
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
      {active === "vadiba" && <TeamStaff teamId={team.id} />}
      {active === "vesture" && <RecordHistory rows={await loadRecordHistory(teams, team.id)} />}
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
