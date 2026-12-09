import { eq } from "drizzle-orm";
import { notFound } from "next/navigation";

import { db } from "@/db/client";
import { seasons } from "@/db/schema";
import { loadSportOptions } from "@/lib/admin-club-data";

import { SeasonForm } from "./season-form";

export default async function AdminSeasonFormPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ sport?: string }>;
}) {
  const [{ id }, { sport }] = await Promise.all([params, searchParams]);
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

  return <SeasonForm mode="edit" season={season} sportName={sportName} />;
}
