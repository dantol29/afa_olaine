import { getFutsalDescription, getHomepagePhoto, getSiteSettings } from "@/lib/site-settings";

import { SiteSettingsForm } from "./site-settings-form";

export default async function AdminSiteSettingsPage() {
  const [settings, futsalDescription, homepagePhoto] = await Promise.all([getSiteSettings(), getFutsalDescription(), getHomepagePhoto()]);

  return <SiteSettingsForm settings={settings} futsalDescription={futsalDescription} homepagePhoto={homepagePhoto} />;
}
