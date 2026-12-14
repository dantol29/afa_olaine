import { loadMenuCounts } from "@/lib/admin-menu-counts";
import { requireAdmin } from "@/lib/admin-session";

export const dynamic = "force-dynamic";

/**
 * The numbers of the left menu. An address of its own because the menu belongs to the layout, which a click from one
 * admin screen to another does not render again: the menu asks here on every change of screen and after a save.
 */
export async function GET() {
  await requireAdmin();
  return Response.json(await loadMenuCounts(), { headers: { "cache-control": "no-store" } });
}
