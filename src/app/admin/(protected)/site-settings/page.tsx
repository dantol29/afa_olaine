import { getSiteSettings, loadHomepagePhoto } from "@/lib/site-settings";

import { SiteSettingsForm } from "./site-settings-form";

export default async function AdminSiteSettingsPage() {
  // The admin reads the database directly, not the public cache, so it always shows what was just saved.
  const [settings, homepagePhoto] = await Promise.all([getSiteSettings(), loadHomepagePhoto()]);

  return <SiteSettingsForm settings={settings} homepagePhoto={homepagePhoto} />;
}
