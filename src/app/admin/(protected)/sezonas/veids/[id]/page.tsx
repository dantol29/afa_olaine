import { notFound } from "next/navigation";

import { RecordCard } from "@/components/admin/record-card";
import { db } from "@/db/client";
import { sports } from "@/db/schema";
import { loadSportsOverview } from "@/lib/admin-club-data";
import { requireAdmin } from "@/lib/admin-session";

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

  return (
    <RecordCard title={sport.name} basePath={`/admin/sezonas/veids/${sport.id}`} table={sports} recordId={sport.id} tab={tab}>
      <SportForm
        mode="edit"
        sport={{
          id: sport.id, key: sport.key, name: sport.name, description: sport.description ?? "",
          mainTeamId: sport.mainTeamId, currentSeasonId: sport.currentSeasonId,
        }}
        // Only an active team of this sport may be the main team, so only those are offered.
        teamOptions={sport.teams.filter((team) => team.isActive).map((team) => ({ id: team.id, name: team.name }))}
        seasonOptions={await Promise.all(sport.seasons.map(async (season) => ({
          id: season.id, name: season.name, emptyTeams: await emptyTeamNames(db, sport.id, season.id),
        })))}
      />
    </RecordCard>
  );
}
