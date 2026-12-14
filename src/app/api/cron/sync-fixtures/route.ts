import { revalidatePath, revalidateTag } from "next/cache";

import { PUBLIC_CONTENT_CACHE_TAG } from "@/lib/public-data-cache";
import { handleCronSync } from "@/lib/sync/run/cron";
import { createRunDeps } from "@/lib/sync/run/server-deps";
import { PAGES_AFTER_WRITE, RUN_RESET_LAYOUTS } from "@/lib/write/audit-write";

export const dynamic = "force-dynamic";

/**
 * The run-level reset of the Ielāde actions (`resetRunPages` there), called from `after()`: `updateTag` is refused
 * there, so the tag is expired at once with `revalidateTag`. Cache calls may only be made in Server Actions and route
 * handlers (src/app/render-revalidation.test.ts), so each has its own function; the list of paths is shared.
 */
function resetRunPages() {
  revalidateTag(PUBLIC_CONTENT_CACHE_TAG, { expire: 0 });
  for (const path of PAGES_AFTER_WRITE) revalidatePath(path);
  for (const layout of RUN_RESET_LAYOUTS) revalidatePath(layout, "layout");
}

/**
 * The schedule's address (`POST` with `Authorization: Bearer <CRON_SECRET>`): starts one run of every connection and
 * answers at once with the run number (202); 401 for a wrong or missing secret, 409 while another run is going, 503
 * when the database is busy with another process. The result is in the run history of the admin.
 */
export async function POST(request: Request) {
  return handleCronSync(request, { secret: process.env.CRON_SECRET, createDeps: () => createRunDeps(resetRunPages) });
}
