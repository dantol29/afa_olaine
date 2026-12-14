import { notFound } from "next/navigation";

import { loadWizardSetup } from "../../../season-wizard-data";
import { SeasonWizard } from "./season-wizard";

import { requireAdmin } from "@/lib/admin-session";

export default async function AdminNewSeasonPage({ params }: { params: Promise<{ id: string }> }) {
  await requireAdmin();
  const { id } = await params;
  const sportId = Number(id);
  if (!Number.isSafeInteger(sportId)) notFound();
  const setup = await loadWizardSetup(sportId);
  if (!setup) notFound();

  return <SeasonWizard setup={setup} />;
}
