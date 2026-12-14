import { notFound } from "next/navigation";

import { RecordCard } from "@/components/admin/record-card";
import { db } from "@/db/client";
import { sports } from "@/db/schema";
import { loadSportsOverview } from "@/lib/admin-club-data";
import { requireAdmin } from "@/lib/admin-session";
import { mainChangeOf, readHomeState } from "@/lib/home-championship-server";

import { emptyTeamNames } from "../../season-wizard-writes";
import { SportForm } from "./sport-form";

export default async function AdminSportFormPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ tab?: string }> }) {
  await requireAdmin();
  const [{ id }, { tab }] = await Promise.all([params, searchParams]);
  if (id === "new") return <SportForm mode="create" teamOptions={[]} seasonOptions={[]} />;

  const sportId = Number(id);
  if (!Number.isSafeInteger(sportId)) notFound();
  const sport = (await loadSportsOverview()).find((row) => row.id === sportId);
  if (!sport) notFound();

  const teamOptions = sport.teams.filter((team) => team.isActive).map((team) => ({ id: team.id, name: team.name }));
  // By the main team picked ("" for none): the homepage's main championship after the save, where it would change.
  const home = await readHomeState(db);
  const mainIfTeam = Object.fromEntries([null, ...teamOptions.map((team) => team.id)].flatMap((teamId) => {
    const change = mainChangeOf(home, { kind: "mainTeam", sportId: sport.id, teamId });
    return change ? [[teamId === null ? "" : String(teamId), change]] : [];
  }));

  return (
    <RecordCard title={sport.name} basePath={`/admin/sezonas/veids/${sport.id}`} table={sports} recordId={sport.id} tab={tab}>
      <SportForm
        mode="edit"
        sport={{
          id: sport.id, key: sport.key, name: sport.name, description: sport.description ?? "",
          mainTeamId: sport.mainTeamId, currentSeasonId: sport.currentSeasonId,
        }}
        // Only an active team of this sport may be the main team, so only those are offered.
        teamOptions={teamOptions}
        mainIfTeam={mainIfTeam}
        seasonOptions={await Promise.all(sport.seasons.map(async (season) => ({
          id: season.id, name: season.name, emptyTeams: await emptyTeamNames(db, sport.id, season.id),
        })))}
      />
    </RecordCard>
  );
}
