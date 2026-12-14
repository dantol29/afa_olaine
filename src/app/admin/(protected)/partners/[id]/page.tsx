import { eq } from "drizzle-orm";
import { notFound } from "next/navigation";

import { RecordCard } from "@/components/admin/record-card";
import { db } from "@/db/client";
import { partners, photos } from "@/db/schema";
import { requireAdmin } from "@/lib/admin-session";

import { PartnerForm } from "./partner-form";

export default async function AdminPartnerFormPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ tab?: string }>;
}) {
  await requireAdmin();
  const [{ id }, { tab }] = await Promise.all([params, searchParams]);

  if (id === "new") {
    return <PartnerForm mode="create" />;
  }

  const partnerId = Number(id);
  if (!Number.isSafeInteger(partnerId)) notFound();
  const [partner] = await db
    .select({
      id: partners.id,
      name: partners.name,
      logoUrl: photos.url,
      size: partners.size,
      needsWhite: partners.needsWhite,
      websiteUrl: partners.websiteUrl,
    })
    .from(partners)
    .innerJoin(photos, eq(photos.id, partners.photoId))
    .where(eq(partners.id, partnerId));
  if (!partner) notFound();

  return (
    <RecordCard title={partner.name} basePath={`/admin/partners/${partner.id}`} table={partners} recordId={partner.id} tab={tab}>
      <PartnerForm mode="edit" partner={partner} />
    </RecordCard>
  );
}
