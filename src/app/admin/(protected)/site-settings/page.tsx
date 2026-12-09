import { getFutsalDescription, getSiteSettings, loadHomepagePhoto } from "@/lib/site-settings";

import { SiteSettingsForm } from "./site-settings-form";

export default async function AdminSiteSettingsPage() {
  // The admin reads the database directly, not the public cache, so it always shows what was just saved.
  const [settings, futsalDescription, homepagePhoto] = await Promise.all([getSiteSettings(), getFutsalDescription(), loadHomepagePhoto()]);

  return <SiteSettingsForm settings={settings} futsalDescription={futsalDescription} homepagePhoto={homepagePhoto} />;
}
