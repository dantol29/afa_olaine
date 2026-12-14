import { redirect } from "next/navigation";

import { requireAdmin } from "@/lib/admin-session";

export default async function IeladePage() {
  await requireAdmin();
  redirect("/admin/ielade/parbaude");
}
