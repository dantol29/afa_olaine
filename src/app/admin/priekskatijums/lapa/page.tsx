import { SiteEnding } from "@/components/site-ending";
import { SiteHeader } from "@/components/site-header";
import { requireAdminSession } from "@/lib/auth";

import { PreviewContent } from "./preview-content";

// The frame of «Priekšskatīt» in the club page form: the public page's header and footer around the content the form
// sends in. Outside the (protected) group so it has no admin menu; the session is checked here all the same.

export const dynamic = "force-dynamic";

export default async function ClubPagePreviewFrame() {
  await requireAdminSession();
  return (
    <main className="min-h-screen bg-[#050505] text-white">
      <SiteHeader />
      <PreviewContent />
      <SiteEnding />
    </main>
  );
}
