import { notFound } from "next/navigation";

import { loadSportsOverview } from "@/lib/admin-club-data";

import { SportForm } from "./sport-form";

export default async function AdminSportFormPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (id === "new") return <SportForm mode="create" teamOptions={[]} seasonOptions={[]} />;

  const sportId = Number(id);
  if (!Number.isSafeInteger(sportId)) notFound();
  const sport = (await loadSportsOverview()).find((row) => row.id === sportId);
  if (!sport) notFound();

  return (
    <SportForm
      mode="edit"
      sport={{
        id: sport.id, key: sport.key, name: sport.name, description: sport.description ?? "",
        mainTeamId: sport.mainTeamId, currentSeasonId: sport.currentSeasonId,
      }}
      // Only an active team of this sport may be the main team, so only those are offered.
      teamOptions={sport.teams.filter((team) => team.isActive).map((team) => ({ id: team.id, name: team.name }))}
      seasonOptions={sport.seasons.map((season) => ({ id: season.id, name: season.name }))}
    />
  );
}
