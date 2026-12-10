import path from "node:path";

import { db } from "@/db/client";
import { requireAdminSession } from "@/lib/auth";
import { crossSiteRefusal, respondWithBundle } from "@/lib/diagnostics/download";
import { createDiagnosticsBundle } from "@/lib/diagnostics/export";
import { UPLOADS_ROOT } from "@/lib/uploads";

export const dynamic = "force-dynamic";

/**
 * Diagnostika → «Lejupielādēt datubāzes kopiju»: a zip of a masked copy of the database and its manifest
 * (src/lib/diagnostics). Only for a signed-in admin: the session is checked first, as in every admin action, and
 * src/proxy.ts keeps guests out of /admin as well. A request another site caused is refused. The copy is made in a
 * private folder of the system's temporary directory and removed before the answer leaves; a refusal answers in
 * plain text with its status.
 */
export async function GET(request: Request) {
  await requireAdminSession();
  const crossSite = crossSiteRefusal(request.headers);
  if (crossSite) return crossSite;
  return respondWithBundle(() => createDiagnosticsBundle({
    database: db,
    databaseUrl: process.env.TURSO_DATABASE_URL,
    forbiddenFolders: [path.join(process.cwd(), "public"), UPLOADS_ROOT],
  }));
}

/** Declared so that HEAD never falls back to GET and starts a whole export for nothing. */
export function HEAD() {
  return new Response(null, { status: 405, headers: { allow: "GET", "cache-control": "no-store" } });
}
