import { eq } from "drizzle-orm";
import { notFound } from "next/navigation";

import { db } from "@/db/client";
import { partners, photos } from "@/db/schema";

import { PartnerForm } from "./partner-form";

export default async function AdminPartnerFormPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;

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

  return <PartnerForm mode="edit" partner={partner} />;
}
