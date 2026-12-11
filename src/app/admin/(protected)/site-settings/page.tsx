import { RecordCard } from "@/components/admin/record-card";
import { siteSettings } from "@/db/schema";
import { requireAdmin } from "@/lib/admin-session";
import { getSiteSettings, loadHomepagePhoto } from "@/lib/site-settings";

import { SETTINGS_ID } from "./settings-writes";
import { SiteSettingsForm } from "./site-settings-form";

export default async function AdminSiteSettingsPage({ searchParams }: { searchParams: Promise<{ tab?: string }> }) {
  await requireAdmin();
  const { tab } = await searchParams;
  // The admin reads the database directly, not the public cache, so it always shows what was just saved.
  const [settings, homepagePhoto] = await Promise.all([getSiteSettings(), loadHomepagePhoto()]);

  return (
    <RecordCard title="Iestatījumi" subtitle="Šī informācija tiek rādīta mājaslapas kājenē (Biedrība, Kontakti)." basePath="/admin/site-settings" table={siteSettings} recordId={SETTINGS_ID} tab={tab}>
      <SiteSettingsForm settings={settings} homepagePhoto={homepagePhoto} />
    </RecordCard>
  );
}
