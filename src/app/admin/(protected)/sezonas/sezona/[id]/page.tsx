import { eq } from "drizzle-orm";
import { notFound } from "next/navigation";

import { RecordCard } from "@/components/admin/record-card";
import { db } from "@/db/client";
import { seasons } from "@/db/schema";
import { loadSportOptions } from "@/lib/admin-club-data";
import { requireAdmin } from "@/lib/admin-session";

import { SeasonForm } from "./season-form";

export default async function AdminSeasonFormPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ sport?: string; tab?: string }>;
}) {
  await requireAdmin();
  const [{ id }, { sport, tab }] = await Promise.all([params, searchParams]);
  const sportOptions = await loadSportOptions();

  if (id === "new") {
    const chosen = sportOptions.find((option) => option.id === Number(sport));
    if (!chosen) notFound();
    return <SeasonForm mode="create" sportId={chosen.id} sportName={chosen.name} />;
  }

  const seasonId = Number(id);
  if (!Number.isSafeInteger(seasonId)) notFound();
  const [season] = await db.select().from(seasons).where(eq(seasons.id, seasonId));
  if (!season) notFound();
  const sportName = sportOptions.find((option) => option.id === season.sportId)?.name ?? "";

  return (
    <RecordCard title={season.name} subtitle={`Sporta veids: ${sportName}`} basePath={`/admin/sezonas/sezona/${season.id}`} table={seasons} recordId={season.id} tab={tab}>
      <SeasonForm mode="edit" season={season} />
    </RecordCard>
  );
}
