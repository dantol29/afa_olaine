import { eq } from "drizzle-orm";
import { notFound } from "next/navigation";

import { RecordCard } from "@/components/admin/record-card";
import { db } from "@/db/client";
import { clubPages } from "@/db/schema";
import { requireAdmin } from "@/lib/admin-session";

import { loadClubPageMedia } from "../club-page-writes";
import { ClubPageForm } from "./club-page-form";

export default async function AdminClubPageEditor({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ tab?: string }> }) {
  await requireAdmin();
  const [{ id }, { tab }] = await Promise.all([params, searchParams]);
  if (id === "new") return <ClubPageForm mode="create" />;
  const pageId = Number(id);
  if (!Number.isSafeInteger(pageId)) notFound();
  const [page] = await db.select().from(clubPages).where(eq(clubPages.id, pageId));
  if (!page) notFound();
  const media = await loadClubPageMedia(page.id, page.layout);
  return (
    <RecordCard title={page.title} subtitle="Publicēta lapa automātiski parādīsies galvenajā navigācijā." basePath={`/admin/club-pages/${page.id}`} table={clubPages} recordId={page.id} tab={tab}>
      <ClubPageForm mode="edit" page={{ ...page, media }} />
    </RecordCard>
  );
}
