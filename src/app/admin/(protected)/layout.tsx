import { type ReactNode, Suspense } from "react";

import { AdminSidebar } from "@/components/admin/admin-sidebar";
import { SavedNotice } from "@/components/admin/saved-notice";
import { LeaveWindow } from "@/components/admin/unsaved-changes";
import { renderStamp } from "@/lib/admin-menu-types";
import { isOwnerSession } from "@/lib/admin-session";

// Admin screens must always read current database state.
export const dynamic = "force-dynamic";

export default async function AdminLayout({ children }: { children: ReactNode }) {
  return (
    <div className="admin-theme flex min-h-screen flex-col bg-[#050505] text-white lg:flex-row lg:pl-64">
      <AdminSidebar stamp={renderStamp()} isOwner={await isOwnerSession()} />
      <main className="admin-main mx-auto w-full max-w-[1660px] min-w-0 flex-1 overflow-x-auto px-6 py-8 sm:px-10 sm:py-12 xl:px-14">{children}</main>
      <Suspense><SavedNotice /></Suspense>
      <LeaveWindow />
    </div>
  );
}
